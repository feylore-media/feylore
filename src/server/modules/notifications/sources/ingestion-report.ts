import { scheduleImportDeferredRetries } from "../../metadata/maintenance.js";
import type { Database } from "../../../db/client.js";
import { IngestionReportingService } from "../../ingest/reporting.js";
import { AuthorizationService } from "../../authorization/service.js";
import { PERMISSIONS } from "../../../../shared/permissions.js";
import type { NotificationService } from "../service.js";
import type { NotificationSource, NotificationDraft } from "../sources.js";
import type { DomainEvent } from "../events.js";

export class IngestionReportNotificationSource implements NotificationSource {
  readonly eventType = "ingestion.report";
  constructor(private readonly db: Database) {}
  async resolve(event: DomainEvent): Promise<NotificationDraft[]> {
    const id = String(event.payload.batchId),
      service = new IngestionReportingService(this.db);
    const batch = (
      await this.db.$client.query(
        "SELECT owner_id FROM ingestion_batches WHERE id=$1",
        [id],
      )
    ).rows[0];
    if (!batch?.owner_id) return [];
    const permissions = await new AuthorizationService(
      this.db,
    ).loadUserPermissions(batch.owner_id);
    if (!permissions.has(PERMISSIONS.INGEST_READ)) return [];
    const inaccessible = await this.db.$client.query(
      `SELECT 1 FROM ingest_items i WHERE batch_id=$1 AND work_id IS NOT NULL
      AND NOT EXISTS(SELECT 1 FROM library_memberships lm WHERE lm.user_id=$2 AND lm.target_type=i.work_type AND lm.target_id=i.work_id) LIMIT 1`,
      [id, batch.owner_id],
    );
    if (inaccessible.rowCount) return [];
    const report = await service.batch(id, batch.owner_id, { limit: 1 });
    const summary = (
      await this.db.$client.query(
        "SELECT payload FROM notifications WHERE recipient_user_id=$1 AND dedupe_key=$2",
        [batch.owner_id, `ingestion:${id}:settled`],
      )
    ).rows[0];
    const mode = report.complete && !summary ? "settled" : "intervention";
    if (mode === "intervention" && !report.exceptions.length) return [];
    if (summary?.payload?.hadExceptions) return [];
    const settings = await this.db.$client.query(
      `SELECT bool_or(policy_snapshot #>> '{processing,reporting,settledSummary}' IS DISTINCT FROM 'false') settled,
        bool_or(policy_snapshot #>> '{processing,reporting,interventionSummary}' IS DISTINCT FROM 'false') intervention
        FROM ingest_items WHERE batch_id=$1`,
      [id],
    );
    if (!settings.rows[0]?.[mode]) return [];
    // Holdings are private. A configured recipient must also own this report.
    return [
      {
        recipient: { kind: "users", userIds: [batch.owner_id] },
        type: "ingestion.report",
        title: mode === "settled" ? "Import settled" : "Import needs attention",
        body: `${report.settled} / ${report.total} settled; ${report.published} published; ${report.deferred} with deferred work. ${report.exceptions.map((e) => `${e.reason}: ${e.count}`).join("; ")}`,
        href: `/activity/ingest?batch=${id}`,
        subjectType: "ingestion_batch",
        subjectId: id,
        dedupeKey: `ingestion:${id}:${mode}`,
        payload: { hadExceptions: report.exceptions.length > 0 },
      },
    ];
  }
}

/** Fair bounded replay after recovery; existing notification persistence owns deduplication. */
export async function deliverIngestionReports(
  db: Database,
  notifications: NotificationService,
) {
  const batches = await db.$client
    .query(`SELECT b.id FROM ingestion_batches b WHERE b.owner_id IS NOT NULL
    AND (NOT EXISTS(SELECT 1 FROM notifications n WHERE n.recipient_user_id=b.owner_id AND n.dedupe_key='ingestion:'||b.id::text||':settled')
      OR (EXISTS(SELECT 1 FROM ingest_items i WHERE i.batch_id=b.id AND (i.enrichment_state='failed'
        OR EXISTS(SELECT 1 FROM ingestion_transfer_intents t WHERE t.item_id=i.id AND (t.cleanup_state='review' OR t.retirement_state='review'))
        OR ((i.policy_snapshot ? 'convertedFrom' OR i.policy_snapshot ? 'enhancedFrom') AND i.terminal_state IN ('failed','needs_attention','unsupported'))
        OR EXISTS(SELECT 1 FROM job_runs j WHERE j.correlation_id=i.id AND j.type IN ('ingest.align','ingest.reprocess') AND j.status='failed')))
        AND NOT EXISTS(SELECT 1 FROM notifications n WHERE n.recipient_user_id=b.owner_id AND n.dedupe_key='ingestion:'||b.id::text||':intervention')))
    ORDER BY b.report_checked_at NULLS FIRST,b.created_at,b.id LIMIT 32`);
  await scheduleImportDeferredRetries(db);
  const source = new IngestionReportNotificationSource(db);
  for (const batch of batches.rows) {
    const drafts = await source.resolve({
      id: batch.id,
      type: source.eventType,
      occurredAt: new Date().toISOString(),
      payload: { batchId: batch.id },
    });
    for (const draft of drafts) await notifications.deliverDraft(draft);
    await db.$client.query(
      "UPDATE ingestion_batches SET report_checked_at=now() WHERE id=$1",
      [batch.id],
    );
  }
}
