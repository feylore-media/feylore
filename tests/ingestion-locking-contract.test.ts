import { describe, expect, it } from "vitest";
import {
  INGESTION_LOCK_ORDER,
  assertLockOrder,
} from "../src/server/modules/ingest/locking-contract.js";

describe("ingestion locking contract", () => {
  it("defines a stable acquisition order", () => {
    expect(INGESTION_LOCK_ORDER[0]).toBe("admission_advisory");
    expect(INGESTION_LOCK_ORDER).toContain("group_id_advisory");
    expect(INGESTION_LOCK_ORDER).toContain("content_identity_advisory");
    expect(INGESTION_LOCK_ORDER).toContain("bibliographic_identity_advisory");
    expect(
      INGESTION_LOCK_ORDER.indexOf("content_identity_advisory"),
    ).toBeLessThan(
      INGESTION_LOCK_ORDER.indexOf("bibliographic_identity_advisory"),
    );
  });

  it("rejects inverted lock acquisition", () => {
    expect(() =>
      assertLockOrder("bibliographic_identity_advisory", "admission_advisory"),
    ).toThrow(/lock order violation/);
    expect(() =>
      assertLockOrder("admission_advisory", "group_id_advisory"),
    ).not.toThrow();
  });
});
