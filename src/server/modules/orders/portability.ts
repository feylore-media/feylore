import { parseAllDocuments, stringify } from "yaml";
import { ValidationError } from "../../../shared/errors.js";
import {
  portableOrderDocumentSchema,
  portableOrderEntrySchema,
  type OrderDetail,
  type PortableOrderDocument,
} from "../../../shared/orders.js";

const MAX_ORDER_YAML_BYTES = 1_000_000;

export function parsePortableOrderYaml(input: string): PortableOrderDocument {
  if (Buffer.byteLength(input, "utf8") > MAX_ORDER_YAML_BYTES) {
    throw new ValidationError("Order YAML exceeds the 1 MB limit");
  }

  const documents = parseAllDocuments(input, {
    version: "1.2",
    uniqueKeys: true,
    strict: true,
    prettyErrors: true,
  });
  if (documents.length !== 1) {
    throw new ValidationError("Order YAML must contain exactly one document");
  }

  const [document] = documents;
  if (!document) throw new ValidationError("Order YAML is empty");
  if (document.errors.length) {
    throw new ValidationError(
      `Invalid Order YAML: ${document.errors[0]!.message}`,
    );
  }

  let value: unknown;
  try {
    value = document.toJS({ maxAliasCount: 0 });
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Invalid YAML references";
    throw new ValidationError(`Invalid Order YAML: ${message}`);
  }
  return portableOrderDocumentSchema.parse(value);
}

export function serializePortableOrder(detail: OrderDetail): string {
  const document = portableOrderDocumentSchema.parse({
    schema_version: 1,
    kind: "media_order",
    id: detail.order.portableId,
    name: detail.revision.name,
    description: detail.revision.description ?? undefined,
    type: detail.revision.type,
    source: detail.revision.source ?? undefined,
    continuity: detail.revision.continuity ?? undefined,
    entries: detail.entries.map((entry) =>
      portableOrderEntrySchema.parse({
        id: entry.id,
        title: entry.title,
        domain: entry.domain,
        creator: entry.creator,
        release_year: entry.releaseYear,
        season_number: entry.seasonNumber,
        episode_number: entry.episodeNumber,
        identifiers: entry.identifiers,
        source: entry.source,
        note: entry.note,
        optional: entry.optional,
        alternatives: entry.alternatives.map((alternative) => ({
          title: alternative.title,
          domain: alternative.domain,
          creator: alternative.creator,
          release_year: alternative.releaseYear,
          season_number: alternative.seasonNumber,
          episode_number: alternative.episodeNumber,
          identifiers: alternative.identifiers,
          source: alternative.source,
        })),
        group: entry.group,
        segment: entry.segment,
      }),
    ),
  });
  return stringify(document, { indent: 2, lineWidth: 0 });
}

export function portableDocumentToCreateInput(
  document: PortableOrderDocument,
  association: { shelfId?: string; clubId?: string },
) {
  return {
    portableId: document.id,
    name: document.name,
    description: document.description,
    type: document.type,
    source: document.source,
    continuity: document.continuity,
    ...association,
    entries: portableDocumentToEntries(document),
  };
}

export function portableDocumentToUpdateInput(
  document: PortableOrderDocument,
  expectedRevision: number,
) {
  return {
    expectedRevision,
    name: document.name,
    description: document.description,
    type: document.type,
    source: document.source,
    continuity: document.continuity,
    entries: portableDocumentToEntries(document),
  };
}

function portableDocumentToEntries(document: PortableOrderDocument) {
  return document.entries.map((entry) => ({
    id: entry.id,
    title: entry.title,
    domain: entry.domain,
    creator: entry.creator,
    releaseYear: entry.release_year,
    seasonNumber: entry.season_number,
    episodeNumber: entry.episode_number,
    identifiers: entry.identifiers,
    source: entry.source,
    note: entry.note,
    optional: entry.optional,
    alternatives: entry.alternatives.map((alternative) => ({
      title: alternative.title,
      domain: alternative.domain,
      creator: alternative.creator,
      releaseYear: alternative.release_year,
      seasonNumber: alternative.season_number,
      episodeNumber: alternative.episode_number,
      identifiers: alternative.identifiers,
      source: alternative.source,
    })),
    group: entry.group,
    segment: entry.segment,
  }));
}
