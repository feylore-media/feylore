import type { MetadataProviderResult } from "../../shared/metadata-contract/index.js";
import { mapCanonicalFields, resolveExternalId } from "./canonical-map.js";
import { mapProviderFields } from "./provider-fields.js";
import type { OpenLibraryRecords } from "./types.js";
import { openLibraryRecordsSchema } from "./validation.js";

export function parseOpenLibraryRecords(
  records: OpenLibraryRecords,
): MetadataProviderResult | null {
  openLibraryRecordsSchema.parse(records);
  const externalId = resolveExternalId(records);
  if (
    !records.edition &&
    !records.work &&
    !records.searchDoc &&
    !records.searchEdition
  ) {
    return null;
  }

  const payload: Record<string, unknown> = {
    ...mapCanonicalFields(records),
    ...mapProviderFields(records),
  };
  payload.$identity = JSON.parse(
    JSON.stringify({
      workId: records.work?.key,
      editionId: records.edition?.key ?? records.searchEdition?.key,
      isbn10:
        records.edition?.isbn_10?.[0] ??
        records.searchEdition?.isbn?.find(
          (isbn) => isbn.replace(/[-\s]/g, "").length === 10,
        ),
      isbn13:
        records.edition?.isbn_13?.[0] ??
        records.searchEdition?.isbn?.find(
          (isbn) => isbn.replace(/[-\s]/g, "").length === 13,
        ),
      fieldScopes: {
        title:
          records.work?.title || records.searchDoc?.key?.startsWith("/works/")
            ? "work"
            : "edition",
        cover:
          records.edition?.covers?.length || records.searchEdition?.cover_i
            ? "edition"
            : "work",
      },
    }),
  );
  if (records.work?.title) payload.title = records.work.title.trim();
  else if (
    records.searchDoc?.key?.startsWith("/works/") &&
    records.searchDoc.title
  )
    payload.title = records.searchDoc.title.trim();

  if (Object.keys(payload).length === 0) return null;

  return {
    externalId,
    payload,
  };
}
