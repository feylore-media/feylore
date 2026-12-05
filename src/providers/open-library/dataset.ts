import type { ProviderDataset } from "../../shared/metadata-datasets.js";
import { parseOpenLibraryRecords } from "./parser.js";
import type {
  OpenLibraryEdition,
  OpenLibraryWork,
  OpenLibraryAuthor,
} from "./types.js";
import { openLibraryRecordsSchema } from "./validation.js";
import { z } from "zod";

const reference = z.object({ key: z.string() });
const recordSchema = z
  .object({
    key: z.string(),
    name: z.string().optional(),
    authors: z
      .array(z.union([z.object({ author: reference }), reference]))
      .max(100)
      .optional(),
    works: z.array(reference).max(100).optional(),
    isbn_10: z.array(z.string()).max(100).optional(),
    isbn_13: z.array(z.string()).max(100).optional(),
  })
  .passthrough();

const normalize = (value: string) =>
  value.normalize("NFKC").trim().replace(/\s+/g, " ").toLowerCase();
const isbnKey = (value: string) =>
  `isbn:${value.replace(/[-\s]/g, "").toUpperCase()}`;
const fields = [
  "key",
  "title",
  "subtitle",
  "name",
  "authors",
  "works",
  "publishers",
  "publish_date",
  "languages",
  "isbn_10",
  "isbn_13",
  "covers",
  "number_of_pages",
  "edition_name",
  "description",
  "physical_format",
  "subjects",
  "first_publish_date",
  "original_languages",
];
export const openLibraryDataset: ProviderDataset = {
  id: "catalog",
  name: "Open Library current catalog",
  license:
    "Internet Archive asserts no new rights; existing contribution rights may apply",
  documentation: "https://openlibrary.org/developers/dumps",
  format: "open-library-tsv",
  containers: ["plain", "gzip"],
  async check(http) {
    const url = "https://openlibrary.org/data/ol_dump_latest.txt.gz";
    const headers = await http.head(url);
    const modified = headers.get("last-modified");
    if (!modified || !Number.isFinite(Date.parse(modified)))
      throw new Error(
        "Open Library download has no usable Last-Modified version",
      );
    return {
      version: new Date(modified).toISOString(),
      modifiedAt: new Date(modified).toISOString(),
      url,
      bytes: Number(headers.get("content-length")) || undefined,
    };
  },
  parse(line) {
    const columns = line.split("\t");
    if (columns.length !== 5)
      throw new SyntaxError("Expected Open Library five-column current dump");
    const [type, id] = columns;
    if (!["/type/edition", "/type/work", "/type/author"].includes(type!))
      return null;
    const raw = JSON.parse(columns[4]!) as Record<string, unknown>;
    if (
      !id ||
      raw.key !== id ||
      !/^\/(books|works|authors)\/OL\d+[MAW]$/.test(id)
    )
      throw new SyntaxError("Invalid Open Library record identity");
    const document = Object.fromEntries(
      fields
        .filter((key) => raw[key] !== undefined)
        .map((key) => [key, raw[key]]),
    );
    recordSchema.parse(document);
    if (type === "/type/edition")
      openLibraryRecordsSchema.parse({ edition: document });
    if (type === "/type/work")
      openLibraryRecordsSchema.parse({ work: document });
    const keys = [`id:${id}`];
    if (type === "/type/edition") {
      for (const value of [
        ...((raw.isbn_10 as string[]) ?? []),
        ...((raw.isbn_13 as string[]) ?? []),
      ])
        keys.push(isbnKey(value));
      if (typeof raw.title === "string")
        keys.push(`title:${normalize(raw.title)}`);
    }
    if (keys.length > 200)
      throw new Error("Excessive Open Library identifiers");
    return { id, kind: type!, document, keys: [...new Set(keys)] };
  },
  async lookup(context, reader) {
    const hints = context.hints ?? {};
    const isbn = hints.isbn13 ?? hints.isbn10 ?? hints.isbn;
    const identifier = hints.openLibraryEditionId;
    const key =
      typeof isbn === "string"
        ? isbnKey(isbn)
        : typeof identifier === "string"
          ? `id:${identifier.startsWith("/books/") ? identifier : `/books/${identifier}`}`
          : typeof hints.title === "string"
            ? `title:${normalize(hints.title)}`
            : undefined;
    if (!key) return null;
    const found = await reader.find(key, 2);
    if (found.length !== 1 || found[0]!.kind !== "/type/edition") return null;
    const edition = found[0]!.document as OpenLibraryEdition;
    const workId = edition.works?.[0]?.key;
    const work = workId
      ? ((await reader.get(workId))?.document as OpenLibraryWork | undefined)
      : undefined;
    const refs =
      edition.authors ?? work?.authors?.map((ref) => ref.author ?? {});
    const authorNames: string[] = [];
    for (const ref of (refs ?? []).slice(0, 100)) {
      const author = ref.key
        ? ((await reader.get(ref.key))?.document as
            OpenLibraryAuthor | undefined)
        : undefined;
      if (author?.name) authorNames.push(author.name);
    }
    if (
      typeof hints.author === "string" &&
      authorNames.length &&
      !authorNames.some(
        (name) => normalize(name) === normalize(hints.author as string),
      )
    )
      return null;
    return parseOpenLibraryRecords({ edition, work, authorNames });
  },
};
