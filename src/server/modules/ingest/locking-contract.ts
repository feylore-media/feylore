/**
 * Ingestion locking contract (acquisition order).
 *
 * Every ingestion-related path that takes database locks must acquire them
 * in this order to avoid deadlocks under concurrent grouping, publication,
 * enrichment, cleanup, scan/reconcile, cancellation, and authorization.
 *
 * Do not hold a database transaction open across filesystem I/O, hashing,
 * external metadata HTTP, FFmpeg, or conversion. Use short transactions for
 * intent/checkpoint updates; perform physical work outside the TX.
 *
 * PostgreSQL deadlocks (SQLSTATE 40P01) must be logged with the error code
 * separately from the human-readable message so recovered deadlocks remain
 * visible in operational metrics.
 */

/** Shared admission / replenish / registration lock family. */
export const INGESTION_ADMISSION_LOCK = 1178949965;
/** Queue registration serialization. */
export const INGESTION_QUEUE_REGISTRATION_LOCK = 1178949966;

/**
 * Ordered lock classes. Lower index is acquired first.
 * Within a class, acquire by ascending stable key (uuid/text) when locking sets.
 */
export const INGESTION_LOCK_ORDER = [
  "admission_advisory",
  "group_key_advisory",
  "group_id_advisory",
  "content_identity_advisory",
  "bibliographic_identity_advisory",
  "ingest_items_row",
  "ingestion_groups_row",
  "transfer_intent_row",
  "publication_intent_row",
  "artifact_row_share",
  "storage_location_share",
  "canonical_work_key_share",
  "authorization_share",
] as const;

export type IngestionLockClass = (typeof INGESTION_LOCK_ORDER)[number];

export function assertLockOrder(
  previous: IngestionLockClass | null,
  next: IngestionLockClass,
): void {
  if (!previous) return;
  const a = INGESTION_LOCK_ORDER.indexOf(previous);
  const b = INGESTION_LOCK_ORDER.indexOf(next);
  if (a > b) {
    throw new Error(
      `Ingestion lock order violation: ${next} after ${previous}`,
    );
  }
}
