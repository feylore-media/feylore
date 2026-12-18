import type { Database } from "../../db/client.js";
import { ConflictError, NotFoundError } from "../../../shared/errors.js";
import { moduleProcessingPolicySchema } from "../../../shared/processing-policy.js";
import { moduleEnrichmentSchema } from "../../../shared/metadata-enrichment.js";
import type {
  IngestionBatchReport,
  IngestionReportItem,
  IngestionIssue,
  UserIngestStatus,
} from "../../../shared/ingestion-reporting.js";

export const reportReason = (value: unknown): string | null =>
  typeof value === "string"
    ? /^[a-z0-9_.:-]{1,120}$/i.test(value)
      ? value
      : "cause_undetermined"
    : null;

function userStatus(
  row: Record<string, unknown>,
  reason: string | null,
  failureClass: string | null,
): UserIngestStatus {
  if (row.pending_cancellation === true) return "cancellation_pending";
  if (
    ["cancel_requested", "batch_cancelled", "cancelled"].includes(
      String(row.error),
    )
  )
    return "cancelled";
  if (row.terminal_state === "duplicate") return "duplicate";
  if (row.terminal_state === "unsupported") return "unsupported";
  if (row.execution_state === "waiting")
    return ["authorization_blocked", "storage_resource_unavailable"].includes(
      reason ?? "",
    ) ||
      ["authorization_blocked", "resource_unavailable"].includes(
        failureClass ?? "",
      )
      ? "waiting_for_administrator"
      : "waiting_to_retry";
  if (row.terminal_state === "needs_attention")
    return [
      "authorization_blocked",
      "capability_disabled",
      "storage_capacity_unavailable",
      "storage_resource_unavailable",
    ].includes(reason ?? "") ||
      ["authorization_blocked", "resource_unavailable"].includes(
        failureClass ?? "",
      ) ||
      /authorization|storage|mount|capability/i.test(String(row.error ?? ""))
      ? "waiting_for_administrator"
      : "needs_attention";
  if (row.terminal_state === "failed" || row.report_outcome === "failed")
    return "failed";
  if (row.publication_state === "published")
    return reason ||
      row.report_outcome === "partial" ||
      row.enrichment_state === "failed"
      ? "available_with_warnings"
      : "available";
  if (row.status === "completed") return "failed";
  return "processing";
}

function issueFor(
  row: Record<string, unknown>,
  reason: string | null,
  status: UserIngestStatus,
  stages: IngestionReportItem["stages"],
  sourceRetained: boolean,
  canRetry: boolean,
  canResolveIdentity: boolean,
  failureClass: string | null,
): IngestionIssue | null {
  if (!reason) return null;
  const published = row.publication_state === "published";
  const itemError = String(row.error ?? "");
  const owner: IngestionIssue["owner"] =
    failureClass === "authorization_blocked" ||
    failureClass === "resource_unavailable" ||
    /^(authorization|storage_|capability_disabled|resource_unavailable)/.test(
      reason,
    ) ||
    /authorization|storage|mount|capability/i.test(itemError)
      ? "administrator"
      : failureClass === "user_action_required" ||
          /identity|grouping|destination_required|review/i.test(
            `${reason} ${itemError}`,
          )
        ? "user"
        : "system";
  const retryEligible =
    ["failed", "needs_attention"].includes(String(row.terminal_state)) &&
    !["unsupported", "duplicate", "cancelled"].includes(status) &&
    !/identity|grouping|destination_required|review/i.test(
      `${reason} ${itemError}`,
    );
  const genericFailure = [
    "operation_failed",
    "stage_failed",
    "cause_undetermined",
    "failed",
  ].includes(reason);
  const causeUndetermined = genericFailure && !failureClass;
  const message = causeUndetermined
    ? "A processing operation failed, and Feylore could not determine the cause."
    : genericFailure && failureClass
      ? `Processing failed (${failureClass}).`
      : reason === "metadata_enrichment_failed"
        ? "The media is available, but optional metadata enrichment did not complete."
        : reason === "embedded_artwork_failed"
          ? "The media is available, but its embedded artwork could not be extracted."
          : owner === "administrator"
            ? "An administrator must resolve an ingestion or storage issue before processing can continue."
            : owner === "user"
              ? "This import needs your review before Feylore can continue."
              : "Feylore could not complete this import.";
  const actions: IngestionIssue["actions"] = [];
  if (retryEligible && canRetry) actions.push("retry");
  if (
    canResolveIdentity &&
    owner === "user" &&
    stages.some(
      (entry) =>
        entry.stage === "identification" &&
        entry.outcome === "needs-review" &&
        entry.reason === "identity_ambiguous",
    ) &&
    /identity/i.test(`${reason} ${itemError}`)
  )
    actions.push("resolve_identity");
  const stage = [...stages]
    .reverse()
    .find((entry) =>
      ["failed", "blocked", "needs-review"].includes(entry.outcome),
    );
  return {
    code: causeUndetermined ? "cause_undetermined" : reason,
    stage: stage?.stage ?? null,
    message,
    severity: published
      ? "warning"
      : retryEligible
        ? "recoverable"
        : "blocking",
    owner,
    retryEligible,
    actions,
    mediaAvailable: published,
    sourceRetained,
    diagnosticReference: stage?.runId ?? null,
    causeUndetermined,
    failureClass,
  };
}

/** Durable evidence owns outcomes; acknowledgements never mutate execution or failures. */
export class IngestionReportingService {
  constructor(private readonly db: Database) {}
  async requireItem(id: string, userId: string, systemWide = false) {
    const result = await this.db.$client.query(
      "SELECT id FROM ingest_items WHERE id=$1 AND ($3::boolean OR submitted_by_user_id=$2)",
      [id, userId, systemWide],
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
    userId: string | null,
    options: {
      batchId?: string;
      itemId?: string;
      cursor?: string;
      limit?: number;
      exceptions?: string;
      reason?: string;
      systemWide?: boolean;
      actorUserId?: string;
      canManageOthers?: boolean;
      includeSubmitter?: boolean;
      activityStatus?: "all" | "processing" | "available" | "issues";
      canRetry?: boolean;
      canCancel?: boolean;
      canResolveIdentity?: boolean;
      newestFirst?: boolean;
    } = {},
  ) {
    const limit = options.limit ?? 50;
    const cursorOperator = options.newestFirst ? "<" : ">";
    const order = options.newestFirst ? "DESC" : "ASC";
    const result = await this.db.$client.query(
      `SELECT r.*, ack.revision=r.report_revision acknowledged,
      t.retirement_state,t.cleanup_state,t.cleanup_reason,
      (SELECT jsonb_agg(g) FROM (SELECT g.id,g.state FROM ingestion_group_members gm JOIN ingestion_groups g ON g.id=gm.group_id WHERE gm.item_id=r.id LIMIT 16) g) groups,
      ($10::uuid IS NOT NULL AND EXISTS(SELECT 1 FROM library_memberships lm WHERE lm.user_id=coalesce($10,$1) AND lm.target_type=r.work_type AND lm.target_id=r.work_id)) accessible,
      CASE r.work_type
        WHEN 'book' THEN (SELECT slug FROM books WHERE id=r.work_id)
        WHEN 'audiobook' THEN (SELECT slug FROM audiobooks WHERE id=r.work_id)
        WHEN 'album' THEN (SELECT slug FROM albums WHERE id=r.work_id)
        WHEN 'movie' THEN (SELECT slug FROM movies WHERE id=r.work_id)
        ELSE NULL
      END AS media_slug,
      (SELECT jsonb_agg(ref) FROM (SELECT DISTINCT rf.representation_id id,f.storage_location_id AS "storageId"
        FROM representation_files rf JOIN files f ON f.id=rf.file_id WHERE rf.file_id=r.file_id LIMIT 100) ref) representations,
      EXISTS(SELECT 1 FROM job_runs active WHERE active.correlation_id=r.id AND active.type IN ('ingest.process','ingest.convert') AND active.status IN ('queued','running')) has_active_execution,
      EXISTS(SELECT 1 FROM job_runs pending WHERE pending.correlation_id=r.id AND pending.type IN ('ingest.process','ingest.convert') AND pending.status IN ('queued','running') AND pending.cancel_requested_at IS NOT NULL) pending_cancellation,
      u.display_name AS submitter_display_name,
      failure.failure_class
      FROM ingestion_item_reports r LEFT JOIN ingestion_exception_acknowledgements ack ON ack.item_id=r.id
      LEFT JOIN ingestion_transfer_intents t ON t.item_id=r.id
      LEFT JOIN users u ON u.id=r.submitted_by_user_id
      LEFT JOIN LATERAL (
        SELECT latest.checkpoint_failure AS failure_class
        FROM (
          SELECT DISTINCT ON (a.stage) a.stage,a.outcome,
            coalesce(a.checkpoint->'timing'->>'failureClass',a.checkpoint->>'failureClass') AS checkpoint_failure,
            a.started_at,a.id
          FROM ingestion_stage_attempts a WHERE a.item_id=r.id
          ORDER BY a.stage,a.started_at DESC,a.id DESC
        ) latest
        WHERE latest.outcome IN ('failed','blocked','needs-review')
        ORDER BY latest.started_at DESC,latest.id DESC LIMIT 1
      ) failure ON true
      WHERE ($8::boolean=true OR r.submitted_by_user_id=$1) AND ($2::uuid IS NULL OR r.batch_id=$2) AND ($3::uuid IS NULL OR r.id=$3)
      AND ($4::uuid IS NULL OR (r.created_at,r.id) ${cursorOperator} (SELECT created_at,id FROM ingest_items WHERE id=$4 AND ($8::boolean=true OR submitted_by_user_id=$1) AND ($2::uuid IS NULL OR batch_id=$2)))
      AND ($5::boolean=false OR (r.exception_reason IS NOT NULL AND ack.revision IS DISTINCT FROM r.report_revision))
      AND ($7::text IS NULL OR r.exception_reason=$7)
      AND ($9::text IS NULL OR $9='all'
        OR ($9='processing' AND r.status<>'completed' AND r.terminal_state IS NULL)
        OR ($9='available' AND r.publication_state='published' AND r.terminal_state IS NULL)
        OR ($9='issues' AND (r.exception_reason IS NOT NULL OR r.terminal_state IS NOT NULL)))
      ORDER BY r.created_at ${order},r.id ${order} LIMIT $6`,
      [
        userId,
        options.batchId ?? null,
        options.itemId ?? null,
        options.cursor ?? null,
        options.exceptions === "true",
        limit + 1,
        options.reason ?? null,
        options.systemWide === true,
        options.activityStatus ?? null,
        options.actorUserId ?? userId,
      ],
    );
    const items: IngestionReportItem[] = result.rows
      .slice(0, limit)
      .map((r) => {
        const reportedReason = reportReason(r.exception_reason);
        const reason =
          reportedReason === "needs_attention" &&
          /identity/i.test(String(r.error ?? ""))
            ? "identity_requires_review"
            : reportedReason;
        const stages = (r.stages ?? []).map(
          (s: IngestionReportItem["stages"][number]) => ({
            ...s,
            reason: reportReason(s.reason),
          }),
        );
        const mediaAvailable = r.publication_state === "published";
        const failureClass = r.failure_class ?? null;
        const status = userStatus(
          r as Record<string, unknown>,
          reason,
          failureClass,
        );
        const sourceRetained = r.retirement_state !== "retired";
        const canActOnItem =
          options.canManageOthers === true ||
          options.actorUserId === r.submitted_by_user_id ||
          (options.actorUserId === undefined && !options.systemWide);
        const issue = issueFor(
          r as Record<string, unknown>,
          reason,
          status,
          stages,
          sourceRetained,
          options.canRetry === true && canActOnItem,
          options.canResolveIdentity === true && canActOnItem,
          failureClass,
        );
        const availableActions = [...(issue?.actions ?? [])];
        if (
          options.canCancel &&
          canActOnItem &&
          r.has_active_execution &&
          !r.pending_cancellation &&
          !mediaAvailable &&
          !availableActions.includes("cancel")
        )
          availableActions.push("cancel");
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
          reason,
          acknowledged: !!r.acknowledged,
          workType: r.accessible ? r.work_type : null,
          workId: r.accessible ? r.work_id : null,
          mediaUrl:
            r.accessible && r.media_slug
              ? r.work_type === "book"
                ? `/books/${encodeURIComponent(r.media_slug)}`
                : r.work_type === "audiobook"
                  ? `/audiobooks/${encodeURIComponent(r.media_slug)}`
                  : r.work_type === "album"
                    ? `/music/albums/${encodeURIComponent(r.media_slug)}`
                    : r.work_type === "movie"
                      ? `/movies/${encodeURIComponent(r.media_slug)}`
                      : null
              : null,
          libraryId: r.target_library_id,
          startedAt: r.created_at.toISOString(),
          completedAt: r.completed_at?.toISOString() ?? null,
          durationMs: r.completed_at
            ? Math.max(0, r.completed_at - r.created_at)
            : null,
          processingMs: Number(r.processing_ms ?? 0),
          enrichment: r.enrichment_state,
          stages,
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
            destinationStorageId: r.accessible
              ? reportReason(r.policy_snapshot?.destinationStorageId)
              : null,
            derivativeStorageId: r.accessible
              ? reportReason(r.policy_snapshot?.derivativeStorageId)
              : null,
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
          userStatus: status,
          cancellationPending: r.pending_cancellation === true,
          executionState: String(r.execution_state ?? r.status ?? "unknown"),
          issueResolution: issue ? "open" : "none",
          mediaAvailable,
          playbackCompatibility: mediaAvailable ? "unknown" : "unavailable",
          issue,
          availableActions,
          ...(options.includeSubmitter
            ? {
                submittedBy: r.submitted_by_user_id
                  ? {
                      id: r.submitted_by_user_id,
                      displayName: r.submitter_display_name ?? "",
                    }
                  : null,
              }
            : {}),
        };
      });
    return {
      items,
      nextCursor: result.rows.length > limit ? items.at(-1)!.id : null,
    };
  }
  async activity(
    userId: string,
    options: {
      systemWide: boolean;
      actorUserId: string;
      canManageOthers: boolean;
      includeSubmitter: boolean;
      status: "all" | "processing" | "available" | "issues";
      cursor?: string;
      limit: number;
      canRetry: boolean;
      canCancel: boolean;
      canResolveIdentity: boolean;
    },
  ) {
    return this.items(options.systemWide ? null : userId, {
      cursor: options.cursor,
      limit: options.limit,
      systemWide: options.systemWide,
      actorUserId: options.actorUserId,
      canManageOthers: options.canManageOthers,
      includeSubmitter: options.includeSubmitter,
      activityStatus: options.status,
      canRetry: options.canRetry,
      canCancel: options.canCancel,
      canResolveIdentity: options.canResolveIdentity,
      newestFirst: true,
    });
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
