import { describe, expect, it } from "vitest";
import {
  INGESTION_LOCK_ORDER,
  assertLockOrder,
  type IngestionLockClass,
} from "../src/server/modules/ingest/locking-contract.js";

/**
 * Regression guard for concurrent publication / grouping lock ordering.
 * Full multi-worker deadlock races remain in backend integration suites;
 * this asserts the documented acquisition sequence for those paths.
 */
describe("concurrent publication lock order", () => {
  it("groups acquire admission before group and identity locks", () => {
    const sequence: IngestionLockClass[] = [
      "admission_advisory",
      "group_key_advisory",
      "group_id_advisory",
      "content_identity_advisory",
      "bibliographic_identity_advisory",
      "ingest_items_row",
      "publication_intent_row",
      "canonical_work_key_share",
    ];
    let previous: IngestionLockClass | null = null;
    for (const next of sequence) {
      expect(() => assertLockOrder(previous, next)).not.toThrow();
      previous = next;
    }
  });

  it("cleanup key-share stays after publication intents", () => {
    expect(INGESTION_LOCK_ORDER.indexOf("publication_intent_row")).toBeLessThan(
      INGESTION_LOCK_ORDER.indexOf("canonical_work_key_share"),
    );
  });
});
