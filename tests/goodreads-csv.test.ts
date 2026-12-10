import { readFile } from "node:fs/promises";
import { describe, expect, it } from "vitest";
import { parseGoodreadsCsv } from "../src/server/modules/imports/goodreads-csv.js";

describe("Goodreads CSV parser", () => {
  it("parses the repository export fixture", async () => {
    const csv = await readFile(
      "docs/references/goodreads_library_export.csv",
      "utf8",
    );
    const records = parseGoodreadsCsv(csv);

    expect(records.length).toBeGreaterThan(0);
    expect(records[0]?.rowNumber).toBe(2);
    expect(records.every((record) => record.title.length > 0)).toBe(true);
    expect(records.some((record) => record.goodreadsId !== null)).toBe(true);
    expect(records.some((record) => record.isbn13 !== null)).toBe(true);
  });

  it("handles quoted fields, Goodreads ISBN expressions and missing values", () => {
    const csv = [
      "\uFEFFBook Id,Title,Author,ISBN13,My Rating,Date Read,Bookshelves,Exclusive Shelf,Private Notes,Read Count,Owned Copies,Spoiler",
      '42,"A, ""quoted"" title","A. Author",="9780306406157",0,2025/03/04,"read, custom-shelf",read,"line one',
      'line two",2,1,"not quote data"',
    ].join("\r\n");

    const [record] = parseGoodreadsCsv(csv);
    expect(record).toMatchObject({
      goodreadsId: "42",
      title: 'A, "quoted" title',
      isbn13: "9780306406157",
      rating: null,
      dateRead: "2025-03-04",
      exclusiveShelf: "read",
      customShelves: ["custom-shelf"],
      privateNotes: "line one\r\nline two",
      readCount: 2,
      ownedCopies: 1,
    });
  });

  it("keeps unknown exclusive shelves and ignores invalid dates", () => {
    const [record] = parseGoodreadsCsv(
      "Title,Date Read,Exclusive Shelf\nA Book,2025/02/30,unrecognized-shelf",
    );
    expect(record?.dateRead).toBeNull();
    expect(record?.customShelves).toEqual(["unrecognized-shelf"]);
  });

  it("rejects malformed quoted input and a missing title column", () => {
    expect(() => parseGoodreadsCsv('Title\n"unfinished')).toThrow(
      "unclosed quote",
    );
    expect(() => parseGoodreadsCsv("Name\nA Book")).toThrow(
      "Title column",
    );
  });
});
