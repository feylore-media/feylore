import { z } from "zod";

export const INGESTION_OUTCOMES = [
  "completed",
  "completed_deferred",
  "partial",
  "needs_attention",
  "duplicate",
  "unsupported",
  "failed",
  "cancelled",
] as const;
export type IngestionOutcome = (typeof INGESTION_OUTCOMES)[number];
export const USER_INGEST_STATUSES = [
  "uploading",
  "processing",
  "cancellation_pending",
  "available",
  "available_with_warnings",
  "needs_attention",
  "waiting_for_administrator",
  "waiting_to_retry",
  "failed",
  "duplicate",
  "unsupported",
  "cancelled",
] as const;
export type UserIngestStatus = (typeof USER_INGEST_STATUSES)[number];
export type IngestionIssueAction =
  | "retry"
  | "cancel"
  | "resolve_identity"
  | "choose_destination"
  | "view_details";
export interface IngestionIssue {
  code: string;
  stage: string | null;
  message: string;
  severity: "warning" | "recoverable" | "blocking";
  owner: "user" | "administrator" | "system";
  retryEligible: boolean;
  actions: IngestionIssueAction[];
  mediaAvailable: boolean;
  sourceRetained: boolean;
  diagnosticReference: string | null;
  causeUndetermined: boolean;
  failureClass: string | null;
}
export const ingestionReportQuery = z.object({
  cursor: z.uuid().optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
  exceptions: z.enum(["true", "false"]).optional(),
  reason: z
    .string()
    .regex(/^[a-z0-9_.:-]{1,120}$/i)
    .optional(),
});
export const publicationReportingPolicy = z.object({
  settledSummary: z.boolean().default(true),
  interventionSummary: z.boolean().default(true),
  recipientUserIds: z.array(z.uuid()).max(32).default([]),
});
export type PublicationReportingPolicy = z.infer<
  typeof publicationReportingPolicy
>;
export interface IngestionReportItem {
  id: string;
  batchId: string | null;
  filename: string;
  source: string;
  outcome: IngestionOutcome | null;
  reason: string | null;
  acknowledged: boolean;
  workType: string | null;
  workId: string | null;
  mediaUrl: string | null;
  libraryId: string | null;
  startedAt: string;
  completedAt: string | null;
  durationMs: number | null;
  processingMs: number;
  enrichment: string;
  stages: {
    id: string;
    stage: string;
    outcome: string;
    reason: string | null;
    runId: string;
    executionId: string;
    durationMs: number | null;
    fallback: boolean | null;
  }[];
  operations: {
    id: string;
    type: string;
    status: string;
    correlationId: string;
  }[];
  retention: { state: string; reason: string | null; cleanup: string } | null;
  policy: Record<string, unknown>;
  representations: { id: string; storageId: string }[];
  groups: { id: string; state: string }[];
  userStatus: UserIngestStatus;
  cancellationPending: boolean;
  executionState: string;
  issueResolution: "open" | "none";
  mediaAvailable: boolean;
  playbackCompatibility:
    "available" | "requires_conversion" | "unknown" | "unavailable";
  issue: IngestionIssue | null;
  availableActions: IngestionIssueAction[];
  submittedBy?: { id: string; displayName: string } | null;
}
export interface IngestionBatchReport {
  id: string;
  ownerId: string;
  startedAt: string;
  completedAt: string | null;
  complete: boolean;
  total: number;
  discovered: number;
  processing: number;
  sources: Record<string, number>;
  settled: number;
  published: number;
  deferred: number;
  outcomes: Partial<Record<IngestionOutcome, number>>;
  exceptions: { reason: string; count: number }[];
  items: IngestionReportItem[];
  nextCursor: string | null;
}

/** CSV formula prefixes must remain inert when a report is opened in a spreadsheet. */
export function ingestionReportCsv(items: IngestionReportItem[]): string {
  const cell = (value: unknown) => {
    let text = String(value ?? "");
    if (/^[\s]*[=+@-]/.test(text)) text = "'" + text;
    return '"' + text.replaceAll('"', '""') + '"';
  };
  return [
    [
      "id",
      "batch",
      "filename",
      "source",
      "outcome",
      "reason",
      "library",
      "workType",
      "workId",
      "enrichment",
      "retention",
      "startedAt",
      "completedAt",
      "durationMs",
    ],
    ...items.map((i) => [
      i.id,
      i.batchId,
      i.filename,
      i.source,
      i.outcome,
      i.reason,
      i.libraryId,
      i.workType,
      i.workId,
      i.enrichment,
      i.retention?.state,
      i.startedAt,
      i.completedAt,
      i.durationMs,
    ]),
  ]
    .map((row) => row.map(cell).join(","))
    .join("\r\n");
}
