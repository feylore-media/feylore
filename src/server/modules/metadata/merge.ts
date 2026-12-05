import type { CanonicalFieldId } from "../../../shared/metadata-fields.js";
import type { MetadataMatchingRules } from "../../../shared/metadata-settings.js";
import {
  getBookCanonicalFieldSpec,
  getBookCanonicalFieldSpecs,
} from "../../../shared/book-metadata-field-kinds.js";

export interface MergeInput {
  fieldPolicies: Map<CanonicalFieldId, string[]>;
  sourcePayloads: Map<string, Record<string, unknown>>;
  overriddenFields: Set<string>;
  matchingRules: MetadataMatchingRules;
  existingValues?: Partial<Record<CanonicalFieldId, unknown>>;
  subjectIdentifiers?: { isbn10?: string; isbn13?: string };
}

export interface MergeResult {
  values: Partial<Record<CanonicalFieldId, unknown>>;
  provenance: Partial<Record<CanonicalFieldId, string>>;
  evidence: Partial<
    Record<
      CanonicalFieldId,
      {
        strategy: string;
        sources: string[];
        score: number;
        alternatives: number;
      }
    >
  >;
}

function buildFieldPayloadKeys(): Partial<
  Record<CanonicalFieldId, string | string[]>
> {
  const result: Partial<Record<CanonicalFieldId, string | string[]>> = {
    narrator: "narrator",
    runtime: "runtime",
    director: "director",
    cast: "cast",
    releaseDate: "releaseDate",
    studio: "studio",
    rating: "rating",
  };
  for (const spec of getBookCanonicalFieldSpecs()) {
    if (spec.mergePayloadKeys) {
      result[spec.id] = spec.mergePayloadKeys;
    }
  }
  return result;
}

const FIELD_PAYLOAD_KEYS = buildFieldPayloadKeys();

export function extractPayloadValueForField(
  payload: Record<string, unknown>,
  fieldId: CanonicalFieldId,
): unknown {
  return extractFieldValue(payload, fieldId);
}

function extractFieldValue(
  payload: Record<string, unknown>,
  fieldId: CanonicalFieldId,
): unknown {
  const keys = FIELD_PAYLOAD_KEYS[fieldId] ?? fieldId;
  const keyList = Array.isArray(keys) ? keys : [keys];
  for (const key of keyList) {
    const val = payload[key];
    if (val !== undefined && val !== null && val !== "") return val;
  }
  return undefined;
}

function isEmptyValue(value: unknown): boolean {
  if (value === undefined || value === null || value === "") return true;
  if (typeof value === "string" && !value.trim()) return true;
  if (Array.isArray(value) && value.length === 0) return true;
  return false;
}

/** Normalizes comparison keys, retaining the winning source's display spelling. */
export function metadataComparisonKey(value: unknown, field?: string): string {
  if (typeof value === "string") {
    let text = value
      .normalize("NFKC")
      .trim()
      .replace(/\s+/g, " ")
      .toLowerCase();
    if (field === "isbn10" || field === "isbn13")
      text = text.replace(/[-\s]/g, "");
    return JSON.stringify(text);
  }
  if (Array.isArray(value))
    return JSON.stringify(
      value.map((v) => metadataComparisonKey(v, field)).sort(),
    );
  if (value && typeof value === "object")
    return JSON.stringify(
      Object.entries(value)
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([k, v]) => [k, metadataComparisonKey(v, field)]),
    );
  return JSON.stringify(value) ?? "";
}

export function mergeMetadataFields(input: MergeInput): MergeResult {
  const values: MergeResult["values"] = {};
  const provenance: MergeResult["provenance"] = {};
  const evidence: MergeResult["evidence"] = {};
  for (const [fieldId, sourceOrder] of input.fieldPolicies) {
    if (input.overriddenFields.has(fieldId)) continue;
    const bookSpec = getBookCanonicalFieldSpec(fieldId);
    if (bookSpec && !bookSpec.sourceMergeable) continue;
    const strategy =
      input.matchingRules.fieldStrategies?.[fieldId] ??
      input.matchingRules.strategy ??
      "consensus";
    const seen = new Set<string>();
    const candidates: Array<{
      source: string;
      value: unknown;
      key: string;
      weight: number;
    }> = [];
    for (const source of sourceOrder) {
      const payload = input.sourcePayloads.get(source);
      if (!payload) continue;
      if (
        input.matchingRules.preferExactEditionMatch &&
        [
          "isbn10",
          "isbn13",
          "pageCount",
          "publisher",
          "publicationDate",
          "edition",
          "physicalFormat",
          "language",
        ].includes(fieldId) &&
        Object.entries(input.subjectIdentifiers ?? {}).some(
          ([field, expected]) =>
            expected &&
            payload[field] &&
            metadataComparisonKey(expected, field) !==
              metadataComparisonKey(payload[field], field),
        )
      )
        continue;
      const value = extractFieldValue(payload, fieldId);
      if (isEmptyValue(value)) continue; // An absent field never votes against another value.
      const info = payload.$provider as { upstreamId?: string } | undefined;
      const upstream = info?.upstreamId ?? source;
      if (seen.has(upstream)) continue;
      seen.add(upstream);
      const weight = input.matchingRules.providerWeights?.[source] ?? 1;
      if (strategy === "weighted" && weight === 0) continue;
      candidates.push({
        source,
        value,
        key: metadataComparisonKey(value, fieldId),
        weight,
      });
    }
    if (!candidates.length) continue;
    const buckets = new Map<
      string,
      { value: unknown; sources: string[]; score: number; rank: number }
    >();
    for (const [rank, c] of candidates.entries()) {
      const bucket = buckets.get(c.key) ?? {
        value: c.value,
        sources: [],
        score: 0,
        rank,
      };
      bucket.sources.push(c.source);
      bucket.score += strategy === "weighted" ? c.weight : 1;
      buckets.set(c.key, bucket);
    }
    const existing = input.existingValues?.[fieldId];
    const existingKey = isEmptyValue(existing)
      ? undefined
      : metadataComparisonKey(existing, fieldId);
    const ranked = [...buckets.entries()].sort(
      ([ak, a], [bk, b]) =>
        (strategy === "priority" ? a.rank - b.rank : b.score - a.score) ||
        Number(bk === existingKey) - Number(ak === existingKey) ||
        a.rank - b.rank ||
        ak.localeCompare(bk),
    );
    const winner = ranked[0]![1];
    if (
      strategy === "union" &&
      candidates.every((c) => Array.isArray(c.value))
    ) {
      // Union is opt-in for collection fields; scalar fields retain consensus behavior.
      const members = new Map<string, unknown>();
      for (const c of candidates)
        for (const member of c.value as unknown[]) {
          const key = metadataComparisonKey(member, fieldId);
          if (!members.has(key)) members.set(key, member);
        }
      values[fieldId] = [...members.values()];
      evidence[fieldId] = {
        strategy,
        sources: candidates.map((c) => c.source),
        score: candidates.length,
        alternatives: buckets.size - 1,
      };
    } else {
      values[fieldId] = winner.value;
      evidence[fieldId] = {
        strategy,
        sources: winner.sources,
        score: winner.score,
        alternatives: buckets.size - 1,
      };
    }
    provenance[fieldId] = winner.sources[0];
  }
  return { values, provenance, evidence };
}

/** Map OPF bibliographic data to canonical field payload shape. */
export function opfToPayload(opf: {
  title?: string;
  subtitle?: string;
  description?: string;
  authors?: string[];
  subjects?: string[];
  publisher?: string;
  date?: string;
  language?: string;
  identifiers?: Array<{ value: string; scheme?: string }>;
  cover?: unknown;
}): Record<string, unknown> {
  const payload: Record<string, unknown> = {};
  if (opf.title) payload.title = opf.title;
  if (opf.subtitle) payload.subtitle = opf.subtitle;
  if (opf.description) payload.description = opf.description;
  if (opf.authors?.length) payload.authors = opf.authors;
  if (opf.subjects?.length) payload.genres = opf.subjects;
  if (opf.publisher) payload.publisher = opf.publisher;
  if (opf.date) payload.publicationDate = opf.date;
  if (opf.language) payload.language = opf.language;
  if (opf.cover) payload.cover = opf.cover;

  const identifierEntries = (opf.identifiers ?? []).map((id) => ({
    scheme: id.scheme,
    value: id.value,
  }));
  if (identifierEntries.length > 0) {
    payload.identifiers = identifierEntries;
  }

  for (const id of opf.identifiers ?? []) {
    const normalized = id.value.replace(/[-\s]/g, "");
    if (/^97[89]\d{10}$/.test(normalized)) {
      payload.isbn13 = normalized;
    } else if (/^\d{9}[\dXx]$/.test(normalized)) {
      payload.isbn10 = normalized.toUpperCase();
    }
  }

  return payload;
}

export function filenameToPayload(data: {
  title?: string;
}): Record<string, unknown> {
  const payload: Record<string, unknown> = {};
  if (data.title) payload.title = data.title;
  return payload;
}
