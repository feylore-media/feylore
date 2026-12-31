import {
  goodreadsImportRecordSchema,
  type GoodreadsImportRecord,
} from "../../../shared/goodreads-import.js";
import { normalizeBookIsbn } from "../../../shared/isbn.js";
import { ValidationError } from "../../../shared/errors.js";

export const GOODREADS_CSV_MAX_BYTES = 5 * 1024 * 1024;
export const GOODREADS_CSV_MAX_RECORDS = 10_000;

function parseCsvRows(input: string): string[][] {
  const text = input.charCodeAt(0) === 0xfeff ? input.slice(1) : input;
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;

  for (let index = 0; index < text.length; index++) {
    const character = text[index]!;
    if (quoted) {
      if (character === '"') {
        if (text[index + 1] === '"') {
          field += '"';
          index++;
        } else {
          quoted = false;
        }
      } else {
        field += character;
      }
      continue;
    }

    if (character === '"' && field.length === 0) {
      quoted = true;
    } else if (character === ",") {
      row.push(field);
      field = "";
    } else if (character === "\n" || character === "\r") {
      if (character === "\r" && text[index + 1] === "\n") index++;
      row.push(field);
      if (row.some((cell) => cell.trim())) rows.push(row);
      row = [];
      field = "";
    } else {
      field += character;
    }
  }

  if (quoted) throw new ValidationError("Goodreads CSV has an unclosed quote");
  if (field.length || row.length) {
    row.push(field);
    if (row.some((cell) => cell.trim())) rows.push(row);
  }
  return rows;
}

function cell(
  values: string[],
  headers: Map<string, number>,
  ...names: string[]
): string {
  for (const name of names) {
    const index = headers.get(name.toLowerCase());
    if (index !== undefined) return (values[index] ?? "").trim();
  }
  return "";
}

function isbnValue(value: string): string | null {
  const unwrapped = value
    .replace(/^=\s*"/, "")
    .replace(/"$/, "")
    .trim();
  return normalizeBookIsbn(unwrapped);
}

function textValue(value: string): string | null {
  const normalized = value.trim();
  return normalized || null;
}

function integerValue(value: string, minimum = 0): number | null {
  if (!/^\d+$/.test(value.trim())) return null;
  const parsed = Number(value.trim());
  return Number.isSafeInteger(parsed) && parsed >= minimum ? parsed : null;
}

function yearValue(value: string): number | null {
  const parsed = integerValue(value, 1);
  return parsed !== null && parsed >= 1000 && parsed <= 9999 ? parsed : null;
}

function dateValue(value: string): string | null {
  const trimmed = value.trim();
  if (!trimmed) return null;
  const match =
    /^(\d{4})[/-](\d{1,2})[/-](\d{1,2})$/.exec(trimmed) ??
    /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(trimmed);
  if (!match) return null;
  const year = Number(match[1]!.length === 4 ? match[1] : match[3]);
  const month = Number(match[1]!.length === 4 ? match[2] : match[1]);
  const day = Number(match[1]!.length === 4 ? match[3] : match[2]);
  const date = new Date(Date.UTC(year, month - 1, day));
  if (
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day
  )
    return null;
  return date.toISOString().slice(0, 10);
}

function shelfNames(value: string): string[] {
  return [
    ...new Set(
      value
        .split(",")
        .map((name) => name.trim())
        .filter(Boolean),
    ),
  ];
}

export function parseGoodreadsCsv(input: string): GoodreadsImportRecord[] {
  const rows = parseCsvRows(input);
  const [headerRow, ...recordRows] = rows;
  if (!headerRow?.some((header) => header.trim().toLowerCase() === "title"))
    throw new ValidationError("Goodreads CSV must include a Title column");
  if (recordRows.length > GOODREADS_CSV_MAX_RECORDS)
    throw new ValidationError(
      `Goodreads CSV exceeds the ${GOODREADS_CSV_MAX_RECORDS} record limit`,
    );

  const headers = new Map(
    headerRow.map((header, index) => [header.trim().toLowerCase(), index]),
  );
  const records: GoodreadsImportRecord[] = [];

  for (const [index, values] of recordRows.entries()) {
    const title = cell(values, headers, "title");
    const exclusiveShelf = textValue(cell(values, headers, "exclusive shelf"));
    const shelves = shelfNames(cell(values, headers, "bookshelves")).filter(
      (shelf) =>
        !["read", "currently-reading", "to-read"].includes(shelf.toLowerCase()),
    );
    if (
      exclusiveShelf &&
      !["read", "currently-reading", "to-read"].includes(
        exclusiveShelf.toLowerCase(),
      )
    )
      shelves.push(exclusiveShelf);

    const rawRating = cell(values, headers, "my rating");
    const parsedRating = integerValue(rawRating, 1);
    const rating =
      rawRating === "0" || !rawRating
        ? null
        : parsedRating !== null && parsedRating <= 5
          ? parsedRating
          : null;
    const record = {
      rowNumber: index + 2,
      goodreadsId: textValue(cell(values, headers, "book id")),
      title,
      authors: [
        cell(values, headers, "author"),
        ...cell(values, headers, "additional authors")
          .split(",")
          .map((author) => author.trim()),
      ].filter(Boolean),
      isbn10: isbnValue(cell(values, headers, "isbn")),
      isbn13: isbnValue(cell(values, headers, "isbn13")),
      publisher: textValue(cell(values, headers, "publisher")),
      binding: textValue(cell(values, headers, "binding")),
      pages: integerValue(cell(values, headers, "number of pages"), 1),
      publicationYear: yearValue(cell(values, headers, "year published")),
      originalPublicationYear: yearValue(
        cell(values, headers, "original publication year"),
      ),
      rating,
      review: textValue(cell(values, headers, "my review")),
      privateNotes: textValue(cell(values, headers, "private notes")),
      dateRead: dateValue(cell(values, headers, "date read")),
      dateAdded: dateValue(cell(values, headers, "date added")),
      exclusiveShelf,
      customShelves: [...new Set(shelves)],
      readCount: integerValue(cell(values, headers, "read count")),
      ownedCopies: integerValue(cell(values, headers, "owned copies")),
    };
    records.push(goodreadsImportRecordSchema.parse(record));
  }

  return records;
}
