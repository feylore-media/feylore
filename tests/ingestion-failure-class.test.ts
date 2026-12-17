import { describe, expect, it, vi } from "vitest";
import type pg from "pg";
import { ForbiddenError, ValidationError } from "../src/shared/errors.js";
import { IdentityReviewError } from "../src/server/modules/ingest/identity.js";
import { registerOptionalEmbeddedArtwork } from "../src/server/modules/ingest/pipeline.js";
import {
  PG_DEADLOCK,
  classifyIngestionFailure,
  isDeadlockError,
  jobOutcomeFor,
  postgresErrorCode,
  resourceUnavailableItemReason,
  retryPolicyFor,
} from "../src/shared/ingestion-failure.js";

describe("ingestion failure classification", () => {
  it("turns invalid optional embedded-artwork metadata into an observable warning", async () => {
    const query = vi.fn().mockResolvedValue({ rows: [], rowCount: 1 });
    const result = await registerOptionalEmbeddedArtwork(
      { query } as unknown as pg.PoolClient,
      crypto.randomUUID(),
      crypto.randomUUID(),
      {
        workType: "album",
        workId: crypto.randomUUID(),
        expressionId: crypto.randomUUID(),
        manifestationId: crypto.randomUUID(),
        representationId: crypto.randomUUID(),
      },
      ["A".repeat(201)],
    );
    expect(result).toEqual({
      outcome: "unavailable",
      reason: "embedded_artwork_failed",
    });
    expect(query).toHaveBeenCalledTimes(1);
    expect(query.mock.calls[0]?.[0]).toContain("'enhancement'");
  });

  it("classifies authorization revocation as non-retrying blocked", () => {
    const err = new ForbiddenError("Intake authorization revoked");
    expect(classifyIngestionFailure(err)).toBe("authorization_blocked");
    expect(classifyIngestionFailure(new ForbiddenError("Nope"))).toBe(
      "authorization_blocked",
    );
    expect(retryPolicyFor("authorization_blocked")).toBe("settle_blocked");
    expect(jobOutcomeFor("authorization_blocked")).toBe("blocked");
  });

  it("treats bare authorization Error strings as authorization blocked", () => {
    expect(
      classifyIngestionFailure(
        new Error("Archive destination authorization revoked"),
      ),
    ).toBe("authorization_blocked");
  });

  it("defers offline / disk resource failures", () => {
    const disk = Object.assign(new Error("ENOSPC: no space left"), {
      code: "ENOSPC",
    });
    expect(classifyIngestionFailure(disk)).toBe("resource_unavailable");
    expect(retryPolicyFor("resource_unavailable")).toBe("defer");
  });

  it("classifies EIO by errno before free-form cancel text in the message", () => {
    const io = Object.assign(new Error("read cancel during I/O"), {
      code: "EIO",
    });
    expect(classifyIngestionFailure(io)).toBe("resource_unavailable");
  });

  it("cancels only on explicit abort signal names", () => {
    const abort = new Error("aborted");
    abort.name = "AbortError";
    expect(classifyIngestionFailure(abort)).toBe("cancelled");
    expect(
      classifyIngestionFailure(new Error("Execution ownership lost")),
    ).toBe("interrupted");
    expect(
      classifyIngestionFailure(new Error("user cancelled the batch")),
    ).not.toBe("cancelled");
  });

  it("records PostgreSQL deadlock codes separately from messages", () => {
    const deadlock = Object.assign(new Error("deadlock detected"), {
      code: PG_DEADLOCK,
    });
    expect(isDeadlockError(deadlock)).toBe(true);
    expect(postgresErrorCode(deadlock)).toBe(PG_DEADLOCK);
    expect(classifyIngestionFailure(deadlock)).toBe("transient");
    expect(retryPolicyFor("transient")).toBe("retry");
  });

  it("maps identity review to user action and invalid archives to permanent", () => {
    expect(
      classifyIngestionFailure(new Error("Identity requires review")),
    ).toBe("user_action_required");
    expect(
      classifyIngestionFailure(new IdentityReviewError("unmatched title")),
    ).toBe("user_action_required");
    expect(classifyIngestionFailure(new Error("Unsafe archive rejected"))).toBe(
      "invalid_input",
    );
    expect(jobOutcomeFor("invalid_input")).toBe("permanent");
  });

  it("sanitizes deferred resource reasons for item storage", () => {
    const disk = Object.assign(new Error("ENOSPC at /data/library/book.epub"), {
      code: "ENOSPC",
    });
    expect(resourceUnavailableItemReason(disk)).toBe(
      "storage_capacity_unavailable",
    );
  });

  it("maps watched ValidationError revocation to authorization blocked", () => {
    expect(
      classifyIngestionFailure(
        new ValidationError("Watched intake authorization revoked"),
      ),
    ).toBe("authorization_blocked");
  });
});
