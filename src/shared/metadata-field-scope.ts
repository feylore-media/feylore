import type { CanonicalFieldId } from "./metadata-fields.js";

/** Bibliographic evidence scope; this does not add a canonical identity level. */
export const EDITION_METADATA_FIELDS = new Set<CanonicalFieldId>([
  "subtitle",
  "contributors",
  "isbn10",
  "isbn13",
  "asin",
  "identifiers",
  "publisher",
  "publicationDate",
  "copyrightDate",
  "physicalFormat",
  "edition",
  "language",
  "publicationCountry",
  "pageCount",
  "cover",
]);

export function editionIsbn(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const digits = value.replace(/[-\s]/g, "").toUpperCase();
  if (/^97[89]\d{10}$/.test(digits))
    return [...digits].reduce(
      (total, digit, index) => total + Number(digit) * (index % 2 ? 3 : 1),
      0,
    ) %
      10 ===
      0
      ? digits
      : undefined;
  if (!/^\d{9}[\dX]$/.test(digits)) return undefined;
  if (
    [...digits].reduce(
      (total, digit, index) =>
        total + (digit === "X" ? 10 : Number(digit)) * (10 - index),
      0,
    ) %
      11 !==
    0
  )
    return undefined;
  const base = "978" + digits.slice(0, 9);
  const sum = [...base].reduce(
    (total, digit, index) => total + Number(digit) * (index % 2 ? 3 : 1),
    0,
  );
  return base + ((10 - (sum % 10)) % 10);
}
