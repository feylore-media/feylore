import { describe, expect, it } from "vitest";
import {
  mergeMetadataFields,
  type MergeInput,
} from "../src/server/modules/metadata/merge.js";
import { metadataMatchingRulesSchema } from "../src/shared/metadata-settings.js";
import type { CanonicalFieldId } from "../src/shared/metadata-fields.js";

function input(
  payloads: Record<string, Record<string, unknown>>,
  subjectIdentifiers?: MergeInput["subjectIdentifiers"],
): MergeInput {
  return {
    fieldPolicies: new Map(
      (
        [
          "title",
          "publisher",
          "publicationDate",
          "pageCount",
          "language",
          "physicalFormat",
          "cover",
        ] as CanonicalFieldId[]
      ).map((field) => [field, Object.keys(payloads)]),
    ),
    sourcePayloads: new Map(Object.entries(payloads)),
    subjectIdentifiers,
    overriddenFields: new Set(),
    matchingRules: metadataMatchingRulesSchema.parse({}),
  };
}
describe("edition-compatible field reconciliation", () => {
  it("allows Work evidence while rejecting conflicting and unproven edition fields even when exact search is disabled", () => {
    const value = input(
      {
        wrong: {
          title: "Work title",
          isbn13: "9780091953638",
          publisher: "Wrong edition",
          pageCount: 900,
        },
        unknown: { publicationDate: "2001", publisher: "Unproven" },
        matching: {
          isbn13: "9780140328721",
          publisher: "Correct edition",
          pageCount: 240,
        },
      },
      { isbn13: "9780140328721" },
    );
    value.matchingRules.preferExactEditionMatch = false;
    expect(mergeMetadataFields(value).values).toMatchObject({
      title: "Work title",
      publisher: "Correct edition",
      pageCount: 240,
    });
    expect(mergeMetadataFields(value).values.publicationDate).toBeUndefined();
  });
  it("recognizes equivalent ISBN-10/13 and rejects inconsistent pairs", () => {
    const value = input(
      {
        matching: { isbn10: "0-14-032872-6", pageCount: 240 },
        inconsistent: {
          isbn10: "0140328726",
          isbn13: "9780091953638",
          publisher: "Conflicting evidence",
        },
      },
      { isbn13: "9780140328721" },
    );
    expect(mergeMetadataFields(value).values.pageCount).toBe(240);
    expect(mergeMetadataFields(value).values.publisher).toBeUndefined();
  });
  it("does not assemble a fictional edition from different provider editions when no target is known", () => {
    const result = mergeMetadataFields(
      input({
        first: {
          title: "Work title",
          isbn13: "9780140328721",
          publisher: "First",
        },
        second: { isbn13: "9780091953638", pageCount: 900 },
      }),
    );
    expect(result.values.title).toBe("Work title");
    expect(result.values.publisher).toBeUndefined();
    expect(result.values.pageCount).toBeUndefined();
  });
  it("pins remote edition evidence to the embedded edition and preserves local metadata without an ISBN", () => {
    const result = mergeMetadataFields(
      input({
        remote: { isbn13: "9780091953638", publisher: "Wrong", pageCount: 999 },
        "embedded.epub.opf": {
          isbn13: "9780140328721",
          publisher: "Embedded",
          pageCount: 240,
        },
      }),
    );
    expect(result.values.publisher).toBe("Embedded");
    expect(result.values.pageCount).toBe(240);
    const unknown = mergeMetadataFields(
      input({
        remote: { isbn13: "9780091953638", pageCount: 999 },
        "embedded.epub.opf": { publisher: "Current file" },
      }),
    );
    expect(unknown.values.publisher).toBe("Current file");
    expect(unknown.values.pageCount).toBeUndefined();
  });
  it("rejects conflicting language/format evidence and permits explicitly Work-level artwork", () => {
    const value = input(
      {
        remote: {
          isbn13: "9780140328721",
          language: "French",
          physicalFormat: "Paperback",
          publisher: "Wrong format",
          cover: { url: "https://example.com/work.jpg" },
          $identity: {
            isbn13: "9780140328721",
            fieldScopes: { cover: "work", pageCount: "work" },
          },
          pageCount: 900,
        },
      },
      { isbn13: "9780140328721" },
    );
    value.subjectEdition = { language: "en", physicalFormat: "EPUB" };
    const result = mergeMetadataFields(value);
    expect(result.values.publisher).toBeUndefined();
    expect(result.values.pageCount).toBeUndefined();
    expect(result.values.cover).toEqual({
      url: "https://example.com/work.jpg",
    });
  });
  it("uses normalized language and ebook format aliases for compatible edition evidence", () => {
    const value = input(
      {
        remote: {
          isbn13: "9780140328721",
          language: "English",
          physicalFormat: "E-book",
          publisher: "Correct",
        },
      },
      { isbn13: "9780140328721" },
    );
    value.subjectEdition = { language: "eng", physicalFormat: "EPUB" };
    expect(mergeMetadataFields(value).values.publisher).toBe("Correct");
  });
});
