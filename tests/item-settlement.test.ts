import { describe, expect, it } from "vitest";
import { settlesIngestExecution } from "../src/server/modules/ingest/item-service.js";
import { ForbiddenError } from "../src/shared/errors.js";
import {
  classifyIngestionFailure,
  resourceUnavailableItemReason,
  retryPolicyFor,
} from "../src/shared/ingestion-failure.js";
import { IdentityReviewError } from "../src/server/modules/ingest/identity.js";

describe("ingest item settlement contract", () => {
  it("settles status for terminal outcomes and leaves non-terminal patches open", () => {
    expect(settlesIngestExecution({ terminalState: "needs_attention" })).toBe(
      true,
    );
    expect(settlesIngestExecution({ status: "completed" })).toBe(true);
    expect(settlesIngestExecution({ status: "queued" })).toBe(false);
    expect(settlesIngestExecution({ terminalState: null })).toBe(false);
    expect(settlesIngestExecution({})).toBe(false);
  });

  it("classifies authorization and identity review as non-retrying blocked", () => {
    expect(classifyIngestionFailure(new ForbiddenError("Nope"))).toBe(
      "authorization_blocked",
    );
    expect(
      classifyIngestionFailure(new IdentityReviewError("ambiguous match")),
    ).toBe("user_action_required");
    expect(retryPolicyFor("authorization_blocked")).toBe("settle_blocked");
  });

  it("stores stable resource reasons instead of raw filesystem messages", () => {
    const disk = Object.assign(
      new Error("ENOSPC: no space left on /var/lib/feylore/media"),
      {
        code: "ENOSPC",
      },
    );
    expect(resourceUnavailableItemReason(disk)).toBe(
      "storage_capacity_unavailable",
    );
    expect(resourceUnavailableItemReason(disk)).not.toMatch(/\/var\//);
  });
});
