import { AppError, ForbiddenError } from "./errors.js";

/**
 * Granular ingestion/job failure classification.
 * Maps to job outcomes and item settlement without conflating
 * "execution finished" (`status=completed`) with successful publication.
 */
export const INGESTION_FAILURE_CLASSES = [
  "transient",
  "resource_unavailable",
  "authorization_blocked",
  "user_action_required",
  "invalid_input",
  "cancelled",
  "interrupted",
  "internal_failure",
] as const;

export type IngestionFailureClass = (typeof INGESTION_FAILURE_CLASSES)[number];

export type JobRetryPolicy =
  | "retry"
  | "defer"
  | "settle_blocked"
  | "settle_permanent"
  | "cancel"
  | "recover";

export function retryPolicyFor(
  failureClass: IngestionFailureClass,
): JobRetryPolicy {
  switch (failureClass) {
    case "transient":
      return "retry";
    case "resource_unavailable":
      return "defer";
    case "authorization_blocked":
    case "user_action_required":
      return "settle_blocked";
    case "invalid_input":
      return "settle_permanent";
    case "cancelled":
      return "cancel";
    case "interrupted":
      return "recover";
    case "internal_failure":
      return "retry";
  }
}

const AUTH_REVOKED =
  /authorization revoked|authorization requires review|module is disabled|mount processing is disabled|forbidden/i;

const INVALID_INPUT =
  /unsafe archive|corrupt|unsupported|invalid (zip|epub|archive|input)|entity declaration|path traversal/i;

/** FS missing files are usually invalid/transient path issues, not offline mounts. */
const RESOURCE_UNAVAILABLE_ERRNO =
  /^(ENOSPC|EDQUOT|EIO|EHOSTUNREACH|ENETUNREACH|ETIMEDOUT)$/;
const RESOURCE_UNAVAILABLE_MESSAGE =
  /offline mount|disk (space|exhaust)|no space left|storage unavailable|mount unavailable|ENOSPC|EDQUOT/i;

const USER_ACTION =
  /requires review|ambiguous|needs.attention|identity requires|duplicate requires|unmatched_or_ambiguous/i;

/** PostgreSQL SQLSTATE for deadlock detected. */
export const PG_DEADLOCK = "40P01";

export function postgresErrorCode(error: unknown): string | undefined {
  if (!error || typeof error !== "object") return undefined;
  const code = (error as { code?: unknown }).code;
  return typeof code === "string" ? code : undefined;
}

export function isDeadlockError(error: unknown): boolean {
  return postgresErrorCode(error) === PG_DEADLOCK;
}

function isForbiddenFailure(error: unknown): boolean {
  return (
    error instanceof ForbiddenError ||
    (error instanceof AppError && error.code === "FORBIDDEN")
  );
}

/** IdentityReviewError lives in the ingest module; match by constructor/name. */
function isIdentityReviewFailure(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const ctor = (error as { constructor?: { name?: string } }).constructor?.name;
  const name = error instanceof Error ? error.name : "";
  return ctor === "IdentityReviewError" || name === "IdentityReviewError";
}

/**
 * Stable item-facing reason for deferred resource failures.
 * Never echo raw errno messages (they may include storage paths).
 */
export function resourceUnavailableItemReason(error: unknown): string {
  const errno =
    error && typeof error === "object"
      ? (error as NodeJS.ErrnoException).code
      : undefined;
  if (errno === "ENOSPC" || errno === "EDQUOT")
    return "storage_capacity_unavailable";
  if (errno === "EIO" || errno === "EHOSTUNREACH" || errno === "ENETUNREACH")
    return "storage_resource_unavailable";
  if (errno === "ETIMEDOUT") return "storage_timeout";
  return "resource_unavailable";
}

export function classifyIngestionFailure(
  error: unknown,
): IngestionFailureClass {
  if (!error) return "internal_failure";

  const name =
    error instanceof Error ? error.name : typeof error === "string" ? "" : "";
  const message =
    error instanceof Error
      ? error.message
      : typeof error === "string"
        ? error
        : String(error);
  const code = postgresErrorCode(error);
  const errno =
    error && typeof error === "object"
      ? (error as NodeJS.ErrnoException).code
      : undefined;

  if (name === "AbortError" || /aborted|ownership lost|cancel/i.test(message))
    return message.toLowerCase().includes("cancel")
      ? "cancelled"
      : "interrupted";

  if (code === PG_DEADLOCK || code === "40001") return "transient";

  if (
    isForbiddenFailure(error) ||
    AUTH_REVOKED.test(message) ||
    errno === "EACCES" ||
    errno === "EPERM"
  )
    return "authorization_blocked";

  if (errno && RESOURCE_UNAVAILABLE_ERRNO.test(errno))
    return "resource_unavailable";

  if (RESOURCE_UNAVAILABLE_MESSAGE.test(message)) return "resource_unavailable";

  if (isIdentityReviewFailure(error) || USER_ACTION.test(message))
    return "user_action_required";

  if (INVALID_INPUT.test(message)) return "invalid_input";

  if (name === "ValidationError" && AUTH_REVOKED.test(message))
    return "authorization_blocked";

  return "internal_failure";
}

/**
 * Maps a failure class onto the existing job Outcome vocabulary.
 * Resource unavailable is reported as blocked at the job layer after the
 * item is placed in waiting/deferred state by the handler.
 */
export function jobOutcomeFor(
  failureClass: IngestionFailureClass,
): "transient" | "permanent" | "blocked" | "cancelled" {
  switch (failureClass) {
    case "transient":
    case "interrupted":
    case "internal_failure":
      return "transient";
    case "invalid_input":
      return "permanent";
    case "cancelled":
      return "cancelled";
    case "resource_unavailable":
    case "authorization_blocked":
    case "user_action_required":
      return "blocked";
  }
}
