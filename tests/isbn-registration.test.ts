import { describe, expect, it } from "vitest";
import { equivalentIsbns, normalizeBookIsbn } from "../src/shared/isbn.js";
import {
  physicalRegistrationSchema,
  physicalLoanSchema,
} from "../src/shared/physical-registration.js";

describe("physical registration identifiers", () => {
  it.each([
    ["ISBN-13: 978-0-306-40615-7", "9780306406157"],
    ["urn:isbn:0-306-40615-2", "0306406152"],
    ["0-8044-2957-x", "080442957X"],
    ["9791090636071", "9791090636071"],
  ])("normalizes and validates %s", (raw, expected) =>
    expect(normalizeBookIsbn(raw)).toBe(expected),
  );
  it.each([
    "",
    "9780306406158",
    "0306406153",
    "X804429570",
    "https://example.com/9780306406157",
    "036000291452",
    "9780306406157<script>",
    "12345678901234567890",
  ])("rejects malformed or non-book content %s", (raw) =>
    expect(normalizeBookIsbn(raw)).toBeNull(),
  );
  it("matches equivalent ISBN-10/13 values without selecting an edition", () => {
    expect(equivalentIsbns("0306406152")).toEqual([
      "9780306406157",
      "0306406152",
    ]);
    expect(equivalentIsbns("080442957X")).toContain("080442957X");
  });
  it("accepts manual reference registration without an ISBN", () => {
    expect(
      physicalRegistrationSchema.safeParse({
        copyId: crypto.randomUUID(),
        reference: { title: "An older book" },
        copy: {},
      }).success,
    ).toBe(true);
    expect(
      physicalRegistrationSchema.safeParse({
        copyId: crypto.randomUUID(),
        workId: "abcdef",
        reference: { title: "Ambiguous" },
        copy: {},
      }).success,
    ).toBe(false);
  });
  it("rejects invalid lending dates and oversized personal data", () => {
    expect(physicalLoanSchema.safeParse({ borrowerName: "   " }).success).toBe(
      false,
    );
    expect(
      physicalLoanSchema.safeParse({
        borrowerName: "Sam",
        lentAt: "2026-12-09T12:00:00Z",
        expectedReturnAt: "2026-12-08T12:00:00Z",
      }).success,
    ).toBe(false);
    expect(
      physicalLoanSchema.safeParse({
        borrowerName: "Sam",
        notes: "x".repeat(2001),
      }).success,
    ).toBe(false);
  });
});
