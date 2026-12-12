import { describe, expect, it } from "vitest";
import { ForbiddenError, ValidationError } from "../src/shared/errors.js";
import {
  PG_DEADLOCK,
  classifyIngestionFailure,
  isDeadlockError,
  jobOutcomeFor,
  postgresErrorCode,
  retryPolicyFor,
} from "../src/shared/ingestion-failure.js";

describe("ingestion failure classification", () => {
  it("classifies authorization revocation as non-retrying blocked", () => {
    const err = new ForbiddenError("Intake authorization revoked");
    expect(classifyIngestionFailure(err)).toBe("authorization_blocked");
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
    expect(classifyIngestionFailure(new Error("Unsafe archive rejected"))).toBe(
      "invalid_input",
    );
    expect(jobOutcomeFor("invalid_input")).toBe("permanent");
  });

  it("maps watched ValidationError revocation to authorization blocked", () => {
    expect(
      classifyIngestionFailure(
        new ValidationError("Watched intake authorization revoked"),
      ),
    ).toBe("authorization_blocked");
  });
});
