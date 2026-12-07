import type { Database } from "../../db/client.js";
import { ConflictError, NotFoundError } from "../../../shared/errors.js";
import { moduleProcessingPolicySchema } from "../../../shared/processing-policy.js";
import { moduleEnrichmentSchema } from "../../../shared/metadata-enrichment.js";
import type {
  IngestionBatchReport,
  IngestionReportItem,
} from "../../../shared/ingestion-reporting.js";

export const reportReason = (value: unknown): string | null =>
  typeof value === "string"
    ? /^[a-z0-9_.:-]{1,120}$/i.test(value)
      ? value
      : "operation_failed"
    : null;

/** Durable evidence owns outcomes; acknowledgements never mutate execution or failures. */
export class IngestionReportingService {
  constructor(private readonly db: Database) {}
  async requireItem(id: string, userId: string) {
    const result = await this.db.$client.query(
      "SELECT id FROM ingest_items WHERE id=$1 AND submitted_by_user_id=$2",
      [id, userId],
    );
    if (!result.rowCount) throw new NotFoundError("Ingest item not found");
  }
  async requireBatch(id: string, userId: string) {
    const result = await this.db.$client.query(
      "SELECT * FROM ingestion_batches WHERE id=$1 AND owner_id=$2",
      [id, userId],
    );
    if (!result.rowCount) throw new NotFoundError("Batch not found");
    return result.rows[0];
  }
  async batches(userId: string, cursor?: string, limit = 50) {
    const result = await this.db.$client.query(
      `SELECT id,created_at FROM ingestion_batches WHERE owner_id=$1
      AND ($2::uuid IS NULL OR (created_at,id)<(SELECT created_at,id FROM ingestion_batches WHERE id=$2 AND owner_id=$1))
      ORDER BY created_at DESC,id DESC LIMIT $3`,
      [userId, cursor ?? null, limit + 1],
    );
    return {
      items: result.rows.slice(0, limit).map((r) => ({
        id: r.id as string,
        startedAt: r.created_at.toISOString() as string,
      })),
      nextCursor:
        result.rows.length > limit
          ? (result.rows[limit - 1].id as string)
          : null,
    };
  }
  async items(
    userId: string,
    options: {
      batchId?: string;
      itemId?: string;
      cursor?: string;
      limit?: number;
      exceptions?: string;
      reason?: string;
    } = {},
  ) {
    const limit = options.limit ?? 50;
    const result = await this.db.$client.query(
      `SELECT r.*, ack.revision=r.report_revision acknowledged,
      t.retirement_state,t.cleanup_state,t.cleanup_reason,
      (SELECT jsonb_agg(g) FROM (SELECT g.id,g.state FROM ingestion_group_members gm JOIN ingestion_groups g ON g.id=gm.group_id WHERE gm.item_id=r.id LIMIT 16) g) groups,
      EXISTS(SELECT 1 FROM library_memberships lm WHERE lm.user_id=$1 AND lm.target_type=r.work_type AND lm.target_id=r.work_id) accessible,
      (SELECT jsonb_agg(ref) FROM (SELECT DISTINCT rf.representation_id id,f.storage_location_id AS "storageId"
        FROM representation_files rf JOIN files f ON f.id=rf.file_id WHERE rf.file_id=r.file_id LIMIT 100) ref) representations
      FROM ingestion_item_reports r LEFT JOIN ingestion_exception_acknowledgements ack ON ack.item_id=r.id
      LEFT JOIN ingestion_transfer_intents t ON t.item_id=r.id
      WHERE r.submitted_by_user_id=$1 AND ($2::uuid IS NULL OR r.batch_id=$2) AND ($3::uuid IS NULL OR r.id=$3)
      AND ($4::uuid IS NULL OR (r.created_at,r.id)>(SELECT created_at,id FROM ingest_items WHERE id=$4 AND submitted_by_user_id=$1 AND ($2::uuid IS NULL OR batch_id=$2)))
      AND ($5::boolean=false OR (r.exception_reason IS NOT NULL AND ack.revision IS DISTINCT FROM r.report_revision))
      AND ($7::text IS NULL OR r.exception_reason=$7)
      ORDER BY r.created_at,r.id LIMIT $6`,
      [
        userId,
        options.batchId ?? null,
        options.itemId ?? null,
        options.cursor ?? null,
        options.exceptions === "true",
        limit + 1,
        options.reason ?? null,
      ],
    );
    const items: IngestionReportItem[] = result.rows
      .slice(0, limit)
      .map((r) => {
        const processing = moduleProcessingPolicySchema
          .partial()
          .safeParse(r.policy_snapshot?.processing ?? {});
        const enrichment = moduleEnrichmentSchema
          .strip()
          .safeParse(r.policy_snapshot?.enrichment);
        return {
          id: r.id,
          batchId: r.batch_id,
          filename: r.original_filename,
          source: r.source_kind,
          outcome: r.report_outcome,
          reason: reportReason(r.exception_reason),
          acknowledged: !!r.acknowledged,
          workType: r.accessible ? r.work_type : null,
          workId: r.accessible ? r.work_id : null,
          libraryId: r.target_library_id,
          startedAt: r.created_at.toISOString(),
          completedAt: r.completed_at?.toISOString() ?? null,
          durationMs: r.completed_at
            ? Math.max(0, r.completed_at - r.created_at)
            : null,
          processingMs: Number(r.processing_ms ?? 0),
          enrichment: r.enrichment_state,
          stages: (r.stages ?? []).map(
            (s: IngestionReportItem["stages"][number]) => ({
              ...s,
              reason: reportReason(s.reason),
            }),
          ),
          operations: r.operations ?? [],
          retention: r.retirement_state
            ? {
                state: r.retirement_state,
                cleanup: r.cleanup_state,
                reason: reportReason(r.cleanup_reason),
              }
            : null,
          policy: {
            module: reportReason(r.policy_snapshot?.module),
            metadata: reportReason(r.policy_snapshot?.metadata),
            enrichment: enrichment.success
              ? {
                  ...enrichment.data,
                  effectiveMode: reportReason(
                    r.policy_snapshot?.enrichment?.effectiveMode,
                  ),
                }
              : null,
            storageMode: reportReason(r.policy_snapshot?.storageMode),
            destinationStorageId: reportReason(
              r.policy_snapshot?.destinationStorageId,
            ),
            derivativeStorageId: reportReason(
              r.policy_snapshot?.derivativeStorageId,
            ),
            retainOriginal: r.policy_snapshot?.retainOriginal === true,
            profile: r.policy_snapshot?.profile
              ? {
                  id: reportReason(r.policy_snapshot.profile.id),
                  version: r.policy_snapshot.profile.version,
                }
              : null,
            processing: processing.success ? processing.data : {},
          },
          representations: r.accessible ? (r.representations ?? []) : [],
          groups: r.groups ?? [],
        };
      });
    return {
      items,
      nextCursor: result.rows.length > limit ? items.at(-1)!.id : null,
    };
  }
  async batch(
    id: string,
    userId: string,
    options: {
      cursor?: string;
      limit?: number;
      exceptions?: string;
      reason?: string;
    } = {},
  ): Promise<IngestionBatchReport> {
    const batch = await this.requireBatch(id, userId);
    const counts = (
      await this.db.$client.query(
        `WITH r AS (SELECT id,status,source_kind,policy_snapshot,execution_state,terminal_state,publication_state,enrichment_state,completed_at,report_outcome,exception_reason,report_revision FROM ingestion_item_reports WHERE batch_id=$1 AND submitted_by_user_id=$2)
        SELECT count(*)::int total,
      count(*) FILTER(WHERE execution_state='settled' OR terminal_state IS NOT NULL OR status='completed')::int settled,
      count(*) FILTER(WHERE publication_state='published')::int published,
      count(*) FILTER(WHERE NOT (coalesce(policy_snapshot,'{}'::jsonb) ? 'convertedFrom' OR coalesce(policy_snapshot,'{}'::jsonb) ? 'enhancedFrom'))::int required_total,
      count(*) FILTER(WHERE NOT (coalesce(policy_snapshot,'{}'::jsonb) ? 'convertedFrom' OR coalesce(policy_snapshot,'{}'::jsonb) ? 'enhancedFrom') AND (execution_state='settled' OR terminal_state IS NOT NULL OR status='completed'))::int required_settled,
      count(*) FILTER(WHERE report_outcome='completed_deferred' OR enrichment_state IN ('pending','processing') OR EXISTS(SELECT 1 FROM job_runs j WHERE j.correlation_id=r.id AND j.type IN ('ingest.align','ingest.reprocess') AND j.status IN ('queued','running')))::int deferred,
      (SELECT jsonb_object_agg(report_outcome,n) FROM (SELECT report_outcome,count(*)::int n FROM r WHERE report_outcome IS NOT NULL GROUP BY report_outcome) totals) outcomes,
      (SELECT jsonb_object_agg(source_kind,n) FROM (SELECT source_kind,count(*)::int n FROM r GROUP BY source_kind) totals) sources,
      (SELECT jsonb_agg(e) FROM (SELECT exception_reason reason,count(*)::int count FROM r LEFT JOIN ingestion_exception_acknowledgements a ON a.item_id=r.id WHERE exception_reason IS NOT NULL AND a.revision IS DISTINCT FROM r.report_revision GROUP BY exception_reason ORDER BY count(*) DESC LIMIT 100) e) exceptions,
      max(completed_at) FILTER(WHERE NOT (coalesce(policy_snapshot,'{}'::jsonb) ? 'convertedFrom' OR coalesce(policy_snapshot,'{}'::jsonb) ? 'enhancedFrom')) completed_at FROM r`,
        [id, userId],
      )
    ).rows[0];
    const complete =
      batch.discovery_closed &&
      counts.required_total === counts.required_settled;
    return {
      id,
      ownerId: userId,
      startedAt: batch.created_at.toISOString(),
      completedAt: complete
        ? (counts.completed_at?.toISOString() ?? batch.created_at.toISOString())
        : null,
      complete,
      total: counts.total,
      discovered: counts.required_total,
      processing: counts.total - counts.settled,
      sources: counts.sources ?? {},
      settled: counts.settled,
      published: counts.published,
      deferred: counts.deferred,
      outcomes: counts.outcomes ?? {},
      exceptions: (counts.exceptions ?? []).map(
        (r: { reason: string; count: number }) => ({
          reason: reportReason(r.reason)!,
          count: r.count,
        }),
      ),
      ...(await this.items(userId, { ...options, batchId: id })),
    };
  }
  async acknowledge(
    id: string,
    userId: string,
    action: "dismiss" | "accept_partial",
  ) {
    await this.requireItem(id, userId);
    const result = await this.db.$client.query(
      `INSERT INTO ingestion_exception_acknowledgements(item_id,revision,action,user_id)
      SELECT id,report_revision,$3,$2 FROM ingestion_item_reports WHERE id=$1 AND submitted_by_user_id=$2
      AND exception_reason IS NOT NULL AND ($3<>'accept_partial' OR report_outcome='partial')
      ON CONFLICT(item_id) DO UPDATE SET revision=excluded.revision,action=excluded.action,user_id=excluded.user_id,acknowledged_at=now() RETURNING item_id`,
      [id, userId, action],
    );
    if (!result.rowCount) throw new ConflictError("No applicable exception");
  }
}
