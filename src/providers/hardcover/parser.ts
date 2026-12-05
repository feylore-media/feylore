import type { MetadataProviderResult } from "../../shared/metadata-contract/index.js";
import { mapCanonicalFields, resolveExternalId } from "./canonical-map.js";
import { selectEdition } from "./edition-selection.js";
import { mapProviderFields } from "./provider-fields.js";
import type { HardcoverRecords } from "./types.js";
import { hardcoverRecordsSchema } from "./validation.js";

export function parseHardcoverRecords(
  records: HardcoverRecords,
  hints?: Record<string, unknown>,
): MetadataProviderResult | null {
  hardcoverRecordsSchema.parse(records);
  const { book, editions } = records;
  if (!book) return null;

  const selectedEdition = selectEdition(editions, hints);

  const payload: Record<string, unknown> = {
    ...mapCanonicalFields({ book, selectedEdition }),
    ...mapProviderFields(book),
  };
  payload.$identity = JSON.parse(
    JSON.stringify({
      workId: book.id?.toString(),
      editionId: selectedEdition?.id?.toString(),
      isbn10: selectedEdition?.isbn_10,
      isbn13: selectedEdition?.isbn_13,
      fieldScopes: { cover: "work" },
    }),
  );

  if (Object.keys(payload).length === 0) return null;

  return {
    externalId: resolveExternalId(book),
    payload,
  };
}
