import { parseAllDocuments, stringify } from "yaml";
import { ValidationError } from "../../../shared/errors.js";
import {
  portableUniverseDocumentSchema,
  type PortableUniverseDocument,
} from "../../../shared/universes.js";

const MAX_UNIVERSE_YAML_BYTES = 1_000_000;

export function parsePortableUniverseYaml(
  input: string,
): PortableUniverseDocument {
  if (Buffer.byteLength(input, "utf8") > MAX_UNIVERSE_YAML_BYTES) {
    throw new ValidationError("Universe YAML exceeds the 1 MB limit");
  }

  const documents = parseAllDocuments(input, {
    version: "1.2",
    uniqueKeys: true,
    strict: true,
    prettyErrors: true,
  });
  if (documents.length !== 1) {
    throw new ValidationError(
      "Universe YAML must contain exactly one document",
    );
  }

  const [document] = documents;
  if (!document) throw new ValidationError("Universe YAML is empty");
  if (document.errors.length) {
    throw new ValidationError(
      `Invalid Universe YAML: ${document.errors[0]!.message}`,
    );
  }

  let value: unknown;
  try {
    value = document.toJS({ maxAliasCount: 0 });
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Invalid YAML references";
    throw new ValidationError(`Invalid Universe YAML: ${message}`);
  }

  const parsed = portableUniverseDocumentSchema.safeParse(value);
  if (!parsed.success) {
    const firstIssue = parsed.error.issues[0];
    const path = firstIssue?.path.length
      ? `${firstIssue.path.join(".")}: `
      : "";
    throw new ValidationError(
      `Invalid Universe YAML: ${path}${firstIssue?.message ?? "Schema validation failed"}`,
    );
  }
  return parsed.data;
}

export function serializePortableUniverse(
  document: PortableUniverseDocument,
): string {
  const validated = portableUniverseDocumentSchema.parse(document);
  return stringify(validated, {
    indent: 2,
    lineWidth: 0,
    sortMapEntries: false,
  });
}

export function makePortableSlug(name: string, fallback = "universe"): string {
  const slug = name
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
  return slug || fallback;
}
