import type { CanonicalFieldId } from "../../../shared/metadata-fields.js";
import type { MetadataMatchingRules } from "../../../shared/metadata-settings.js";
import {
  EDITION_METADATA_FIELDS,
  editionIsbn,
} from "../../../shared/metadata-field-scope.js";
import { resolveLanguage } from "../../../shared/metadata-formatting.js";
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
  subjectIdentifiers?: { isbn10?: string; isbn13?: string; asin?: string };
  subjectEdition?: { language?: string; physicalFormat?: string };
}

export interface MergeResult {
  selectedValues: Partial<Record<CanonicalFieldId, unknown>>;
  candidates: Partial<
    Record<
      CanonicalFieldId,
      Array<{
        source: string;
        upstream: string;
        raw: unknown;
        normalized: string;
        status: string;
        weight: number;
      }>
    >
  >;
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
        tie?: boolean;
        tieResolution?: string;
      }
    >
  >;
}

function buildFieldPayloadKeys(): Partial<
  Record<CanonicalFieldId, string | string[]>
> {
  const result: Partial<Record<CanonicalFieldId, string | string[]>> = {
    narrator: ["narrator", "narrators"],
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

export function permitsMetadataFieldUpdate(
  field: CanonicalFieldId,
  existing: unknown,
  rules: MetadataMatchingRules,
  protectedFields: Set<string>,
): boolean {
  if (protectedFields.has(field)) return false;
  const policy =
    rules.fieldUpdatePolicies?.[field] ?? rules.updatePolicy ?? "replace";
  if (policy === "preserve") return false;
  return !(
    (policy === "fill-missing" ||
      ((field === "cover" || field === "photo") && rules.preserveArtwork)) &&
    !isEmptyValue(existing)
  );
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
  const ids = (payload: Record<string, unknown>) => {
    const identity = payload.$identity as
      { isbn13?: string; isbn10?: string; asin?: string } | undefined;
    const values = identity ?? payload;
    const isbn = [
      ...new Set(
        [editionIsbn(values.isbn13), editionIsbn(values.isbn10)].filter(
          (id): id is string => !!id,
        ),
      ),
    ];
    return isbn.length
      ? isbn
      : typeof values.asin === "string"
        ? [`asin:${values.asin.trim().toUpperCase()}`]
        : [];
  };
  const orderedSources = [...new Set([...input.fieldPolicies.values()].flat())];
  const isLocal = (source: string) =>
    source.startsWith("embedded.") || source.startsWith("media.process");
  const explicitIds = ids(input.subjectIdentifiers ?? {});
  const subjectIds = explicitIds.length
    ? explicitIds
    : ids(input.existingValues ?? {});
  const localPayload = orderedSources
    .filter(isLocal)
    .map((source) => input.sourcePayloads.get(source))
    .find(Boolean);
  const localAnchor = orderedSources
    .filter(isLocal)
    .map((source) => input.sourcePayloads.get(source))
    .find((payload) => payload && ids(payload).length === 1);
  const anchor =
    localAnchor ??
    orderedSources
      .map((source) => input.sourcePayloads.get(source))
      .find((payload) => payload && ids(payload).length === 1);
  const anchorIds = subjectIds.length ? subjectIds : anchor ? ids(anchor) : [];
  const constraints = input.subjectEdition ?? localPayload ?? anchor ?? {};
  const editionKey = (payload: Record<string, unknown>) => {
    const identity = payload.$identity as { editionId?: string } | undefined;
    const provider = payload.$provider as { upstreamId?: string } | undefined;
    return identity?.editionId && provider?.upstreamId
      ? `${provider.upstreamId}:${identity.editionId}`
      : undefined;
  };
  const selectedEditionKey = orderedSources
    .map((source) => input.sourcePayloads.get(source))
    .filter((payload): payload is Record<string, unknown> => !!payload)
    .map(editionKey)
    .find(Boolean);
  const cohorts = new Set(
    orderedSources
      .filter((source) => !isLocal(source))
      .map((source) => input.sourcePayloads.get(source))
      .filter((payload): payload is Record<string, unknown> => !!payload)
      .flatMap((payload) =>
        ids(payload).length
          ? ids(payload)
          : editionKey(payload)
            ? [editionKey(payload)!]
            : [],
      ),
  );
  const ambiguous =
    !subjectIds.length && !localAnchor && (cohorts.size > 1 || !!localPayload);
  const invalidTarget =
    !!input.subjectIdentifiers &&
    Object.values(input.subjectIdentifiers).some(
      (value) => typeof value === "string" && value.trim(),
    ) &&
    !explicitIds.length;
  const editionCompatible = (
    source: string,
    payload: Record<string, unknown>,
  ) => {
    const candidateIds = ids(payload);
    if (candidateIds.length > 1) return false; // Internally inconsistent ISBN-10/13 evidence.
    const local = isLocal(source);
    if (!local && (ambiguous || invalidTarget)) return false;
    if (anchorIds.length) {
      if (
        candidateIds.length
          ? !candidateIds.some((id) => anchorIds.includes(id))
          : !local
      )
        return false;
    } else if (
      !local &&
      (!selectedEditionKey || editionKey(payload) !== selectedEditionKey)
    )
      return false;
    const constraintKey = (value: unknown, field: string) => {
      if (typeof value !== "string") return metadataComparisonKey(value, field);
      if (field === "language")
        return metadataComparisonKey(resolveLanguage(value, "locale"));
      const normalized = value.toLowerCase().replace(/[^a-z0-9]/g, "");
      return [
        "epub",
        "pdf",
        "mobi",
        "azw",
        "azw3",
        "fb2",
        "ebook",
        "digital",
        "electronic",
      ].includes(normalized)
        ? "ebook"
        : normalized;
    };
    return !["language", "physicalFormat"].some(
      (field) =>
        constraints[field as keyof typeof constraints] &&
        payload[field] &&
        constraintKey(constraints[field as keyof typeof constraints], field) !==
          constraintKey(payload[field], field),
    );
  };
  const values: MergeResult["values"] = {};
  const provenance: MergeResult["provenance"] = {};
  const evidence: MergeResult["evidence"] = {};
  const diagnostics: MergeResult["candidates"] = {};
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
      const raw = payload ? extractFieldValue(payload, fieldId) : undefined;
      const upstream =
        (payload?.$provider as { upstreamId?: string } | undefined)
          ?.upstreamId ?? source;
      const weight =
        input.matchingRules.fieldProviderWeights?.[fieldId]?.[source] ??
        input.matchingRules.providerWeights?.[source] ??
        1;
      const diagnostic = {
        source,
        upstream,
        raw: raw ?? null,
        normalized: metadataComparisonKey(raw, fieldId),
        status: "eligible",
        weight,
      };
      (diagnostics[fieldId] ??= []).push(diagnostic);
      if (!payload) {
        diagnostic.status = "unavailable-abstention";
        continue;
      }
      const scopes = (
        payload.$identity as
          { fieldScopes?: Record<string, string> } | undefined
      )?.fieldScopes;
      // Only artwork may explicitly be Work-level despite its edition default.
      const editionField =
        (EDITION_METADATA_FIELDS.has(fieldId) &&
          !(fieldId === "cover" && scopes?.cover === "work")) ||
        scopes?.[fieldId] === "edition";
      if (editionField && !editionCompatible(source, payload)) {
        diagnostic.status = "incompatible-edition";
        continue;
      }
      const value = extractFieldValue(payload, fieldId);
      if (isEmptyValue(value)) {
        diagnostic.status = "missing-abstention";
        continue;
      }
      if (
        (fieldId === "isbn10" || fieldId === "isbn13") &&
        !editionIsbn(value)
      ) {
        diagnostic.status = "invalid-identifier";
        continue;
      }
      if (seen.has(upstream)) {
        diagnostic.status = "duplicate-upstream";
        continue;
      }
      seen.add(upstream);
      if (strategy === "weighted" && weight === 0) {
        diagnostic.status = "zero-weight";
        continue;
      }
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
        tie:
          strategy !== "priority" &&
          ranked.filter(([, bucket]) => bucket.score === winner.score).length >
            1,
        tieResolution:
          strategy === "priority"
            ? "provider-order"
            : ranked.filter(([, bucket]) => bucket.score === winner.score)
                  .length > 1
              ? ranked[0]![0] === existingKey
                ? "existing-canonical-value"
                : "configured-source-order"
              : "highest-score",
      };
    }
    provenance[fieldId] = winner.sources[0];
  }
  const selectedValues = { ...values };
  // Selection never grants permission to replace an existing value.
  for (const field of Object.keys(values) as CanonicalFieldId[]) {
    if (
      !permitsMetadataFieldUpdate(
        field,
        input.existingValues?.[field],
        input.matchingRules,
        input.overriddenFields,
      )
    ) {
      delete values[field];
      delete provenance[field];
    }
  }
  return {
    values,
    selectedValues,
    provenance,
    evidence,
    candidates: diagnostics,
  };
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
