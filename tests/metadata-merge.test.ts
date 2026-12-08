import { describe, it, expect } from "vitest";
import {
  mergeMetadataFields,
  opfToPayload,
} from "../src/server/modules/metadata/merge.js";
import type { CanonicalFieldId } from "../src/shared/metadata-fields.js";

describe("metadata merge engine", () => {
  const fieldPolicies = new Map<CanonicalFieldId, string[]>([
    ["title", ["hardcover", "open-library", "embedded.epub.opf"]],
    ["authors", ["open-library", "embedded.epub.opf"]],
  ]);

  it("resolves fields by priority order", () => {
    const sourcePayloads = new Map<string, Record<string, unknown>>([
      ["hardcover", { title: "Hardcover Title" }],
      ["open-library", { title: "OL Title", authors: ["Author A"] }],
      ["embedded.epub.opf", { title: "OPF Title", authors: ["Author B"] }],
    ]);
    const { values, provenance } = mergeMetadataFields({
      fieldPolicies,
      sourcePayloads,
      overriddenFields: new Set(),
      matchingRules: {
        preferIsbnMatching: true,
        fillMissingFromLowerPriority: true,
        preferExactEditionMatch: true,
      },
    });
    expect(values.title).toBe("Hardcover Title");
    expect(provenance.title).toBe("hardcover");
    expect(values.authors).toEqual(["Author A"]);
    expect(provenance.authors).toBe("open-library");
  });

  it("respects user overrides", () => {
    const sourcePayloads = new Map<string, Record<string, unknown>>([
      ["hardcover", { title: "Hardcover Title" }],
    ]);
    const { values } = mergeMetadataFields({
      fieldPolicies,
      sourcePayloads,
      overriddenFields: new Set(["title"]),
      matchingRules: {
        preferIsbnMatching: true,
        fillMissingFromLowerPriority: true,
        preferExactEditionMatch: true,
      },
    });
    expect(values.title).toBeUndefined();
  });

  it("maps OPF data to canonical payload", () => {
    const payload = opfToPayload({
      title: "Book",
      authors: ["Alice"],
      identifiers: [{ value: "9780000000000" }],
    });
    expect(payload.title).toBe("Book");
    expect(payload.isbn13).toBe("9780000000000");
  });
});

describe("administration reconciliation and update controls", () => {
  const base = {
    preferIsbnMatching: true,
    fillMissingFromLowerPriority: true,
    preferExactEditionMatch: true,
  };
  it("keeps selection independent from fill, preservation, artwork and protected clears", () => {
    const input = {
      fieldPolicies: new Map<CanonicalFieldId, string[]>([
        ["title", ["first", "second"]],
        ["description", ["first"]],
        ["cover", ["first"]],
        ["subtitle", ["first"]],
      ]),
      sourcePayloads: new Map([
        [
          "first",
          {
            title: "Winner",
            description: "New description",
            subtitle: "New subtitle",
            cover: { url: "https://covers.example/new" },
            $identity: { fieldScopes: { cover: "work" } },
          },
        ],
        ["second", { title: "Other" }],
      ]),
      overriddenFields: new Set(["subtitle"]),
      existingValues: {
        title: "Existing",
        description: null,
        cover: "existing-cover",
        subtitle: null,
      },
      matchingRules: {
        ...base,
        updatePolicy: "fill-missing" as const,
        preserveArtwork: true,
        fieldUpdatePolicies: { title: "preserve" as const },
      },
    };
    const result = mergeMetadataFields(input);
    expect(result.selectedValues.title).toBe("Winner");
    expect(result.values).toEqual({ description: "New description" });
    expect(result.provenance.title).toBeUndefined();
  });
  it("uses field weights, independent upstream identity, abstentions and deterministic ties", () => {
    const input = {
      fieldPolicies: new Map<CanonicalFieldId, string[]>([
        ["title", ["a", "cache-a", "b", "missing", "unavailable"]],
      ]),
      sourcePayloads: new Map<string, Record<string, unknown>>([
        ["a", { title: "One", $provider: { upstreamId: "same" } }],
        ["cache-a", { title: "One", $provider: { upstreamId: "same" } }],
        ["b", { title: "Two" }],
        ["missing", {}],
      ]),
      overriddenFields: new Set<string>(),
      existingValues: { title: "Two" },
      matchingRules: { ...base },
    };
    const tied = mergeMetadataFields(input);
    expect(tied.values.title).toBe("Two");
    expect(tied.evidence.title).toMatchObject({
      tie: true,
      tieResolution: "existing-canonical-value",
    });
    const weighted = mergeMetadataFields({
      ...input,
      matchingRules: {
        ...base,
        strategy: "weighted",
        fieldProviderWeights: { title: { a: 3, b: 2 } },
      },
    });
    expect(weighted.values.title).toBe("One");
    expect(
      weighted.candidates.title?.map((candidate) => candidate.status),
    ).toEqual([
      "eligible",
      "duplicate-upstream",
      "eligible",
      "missing-abstention",
      "unavailable-abstention",
    ]);
    expect(
      mergeMetadataFields({
        ...input,
        matchingRules: { ...base, strategy: "priority" },
      }).values.title,
    ).toBe("One");
  });
});
