import { describe, expect, it, afterEach } from "vitest";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { crc32, deflateRawSync } from "node:zlib";
import {
  ArchiveSafetyError,
  inspectArchive,
  readArchiveEntry,
  type ArchiveLimits,
} from "../src/server/modules/media-extraction/archive.js";
import {
  extractFb2,
  inspectPublication,
  parseComicInfo,
} from "../src/server/modules/media-extraction/publications.js";
import { inspectAudio } from "../src/server/modules/media-extraction/audio.js";
import {
  inspectVideo,
  parseMovieFilename,
} from "../src/server/modules/media-extraction/video.js";
import {
  renderDestinationTemplate,
  validateDestinationTemplate,
} from "../src/shared/media-processing.js";

const DEFAULT_LIMITS: ArchiveLimits = {
  INGEST_ARCHIVE_MAX_BYTES: 10 * 1024 * 1024,
  INGEST_ARCHIVE_MAX_ENTRIES: 50,
  INGEST_ARCHIVE_MAX_DEPTH: 6,
  INGEST_ARCHIVE_MAX_EXPANDED_BYTES: 2 * 1024 * 1024,
  INGEST_TEMP_MAX_BYTES: 1 * 1024 * 1024,
};

const tempDirs: string[] = [];

async function makeTempDir() {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "feylore-safety-unit-"));
  tempDirs.push(dir);
  return dir;
}

/** Build a minimal spec-valid or intentionally crafted ZIP buffer for safety tests. */
function buildZip(
  entries: Array<{
    name: string;
    content: Buffer | string;
    method?: 0 | 8;
    externalAttrs?: number;
    declaredSize?: number;
    flags?: number;
    localNameOverride?: string;
  }>,
): Buffer {
  const localParts: Buffer[] = [];
  const centralParts: Buffer[] = [];
  let offset = 0;

  for (const e of entries) {
    const raw = Buffer.isBuffer(e.content) ? e.content : Buffer.from(e.content);
    const method = e.method ?? 0;
    const body = method === 8 ? deflateRawSync(raw) : raw;
    const crc = crc32(raw);
    const nameBuf = Buffer.from(e.name, "utf8");
    const localNameBuf = Buffer.from(e.localNameOverride ?? e.name, "utf8");
    const flags = e.flags ?? 0;
    const size = e.declaredSize ?? raw.length;

    const localHeader = Buffer.alloc(30);
    localHeader.writeUInt32LE(0x04034b50, 0);
    localHeader.writeUInt16LE(20, 4);
    localHeader.writeUInt16LE(flags, 6);
    localHeader.writeUInt16LE(method, 8);
    localHeader.writeUInt32LE(crc, 14);
    localHeader.writeUInt32LE(body.length, 18);
    localHeader.writeUInt32LE(size, 22);
    localHeader.writeUInt16LE(localNameBuf.length, 26);

    localParts.push(localHeader, localNameBuf, body);

    const centralHeader = Buffer.alloc(46);
    centralHeader.writeUInt32LE(0x02014b50, 0);
    centralHeader.writeUInt16LE(0x031e, 4); // Unix creator
    centralHeader.writeUInt16LE(20, 6);
    centralHeader.writeUInt16LE(flags, 8);
    centralHeader.writeUInt16LE(method, 10);
    centralHeader.writeUInt32LE(crc, 16);
    centralHeader.writeUInt32LE(body.length, 20);
    centralHeader.writeUInt32LE(size, 24);
    centralHeader.writeUInt16LE(nameBuf.length, 28);
    centralHeader.writeUInt32LE(e.externalAttrs ?? 0x81a40000, 38);
    centralHeader.writeUInt32LE(offset, 42);

    centralParts.push(centralHeader, nameBuf);
    offset += localHeader.length + localNameBuf.length + body.length;
  }

  const centralBuf = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);

  return Buffer.concat([...localParts, centralBuf, eocd]);
}

afterEach(async () => {
  while (tempDirs.length) {
    const dir = tempDirs.pop()!;
    await fs.rm(dir, { recursive: true, force: true }).catch(() => {});
  }
});

describe("Intake archive & format safety (DB-free unit)", () => {
  it("rejects ZIP path traversal, backslashes, encoded traversal, and Windows reserved names", async () => {
    const dir = await makeTempDir();
    const unsafeNames = [
      "../escape.txt",
      "a/../../escape.txt",
      "/absolute.txt",
      "win\\path.txt",
      "enc%2e%2e/file.txt",
      "CON.txt",
      "folder/nul.epub",
      "trailing./file.txt",
    ];
    for (const [idx, name] of unsafeNames.entries()) {
      const file = path.join(dir, `unsafe-${idx}.zip`);
      await fs.writeFile(file, buildZip([{ name, content: "x" }]));
      await expect(inspectArchive(file, DEFAULT_LIMITS)).rejects.toThrow(
        ArchiveSafetyError,
      );
    }
  });

  it("rejects symlink entries, encrypted entries, conflicting local names, and aliased case-insensitive entries", async () => {
    const dir = await makeTempDir();

    const symlinkZip = path.join(dir, "symlink.zip");
    await fs.writeFile(
      symlinkZip,
      buildZip([
        {
          name: "link.txt",
          content: "/etc/passwd",
          externalAttrs: 0xa1ff0000, // S_IFLNK
        },
      ]),
    );
    await expect(inspectArchive(symlinkZip, DEFAULT_LIMITS)).rejects.toThrow(
      ArchiveSafetyError,
    );

    const encryptedZip = path.join(dir, "encrypted.zip");
    await fs.writeFile(
      encryptedZip,
      buildZip([{ name: "secret.txt", content: "abc", flags: 0x01 }]),
    );
    await expect(inspectArchive(encryptedZip, DEFAULT_LIMITS)).rejects.toThrow(
      ArchiveSafetyError,
    );

    const conflictZip = path.join(dir, "conflict.zip");
    await fs.writeFile(
      conflictZip,
      buildZip([
        {
          name: "safe.txt",
          localNameOverride: "other.txt",
          content: "abc",
        },
      ]),
    );
    await expect(inspectArchive(conflictZip, DEFAULT_LIMITS)).rejects.toThrow(
      ArchiveSafetyError,
    );

    const aliasZip = path.join(dir, "alias.zip");
    await fs.writeFile(
      aliasZip,
      buildZip([
        { name: "Book.txt", content: "1" },
        { name: "book.txt", content: "2" },
      ]),
    );
    await expect(inspectArchive(aliasZip, DEFAULT_LIMITS)).rejects.toThrow(
      ArchiveSafetyError,
    );
  });

  it("rejects nested archives by default, archive expansion bombs, and entry depth/count limits", async () => {
    const dir = await makeTempDir();

    const nestedZip = path.join(dir, "nested.zip");
    await fs.writeFile(
      nestedZip,
      buildZip([{ name: "inner.zip", content: "PK\x03\x04" }]),
    );
    await expect(inspectArchive(nestedZip, DEFAULT_LIMITS)).rejects.toThrow(
      ArchiveSafetyError,
    );

    // Deflate bomb: declared size exceeds expanded limit
    const bombZip = path.join(dir, "bomb.zip");
    await fs.writeFile(
      bombZip,
      buildZip([
        {
          name: "huge.txt",
          content: Buffer.alloc(2048, 0x41),
          method: 8,
          declaredSize: DEFAULT_LIMITS.INGEST_ARCHIVE_MAX_EXPANDED_BYTES + 1,
        },
      ]),
    );
    await expect(inspectArchive(bombZip, DEFAULT_LIMITS)).rejects.toThrow(
      ArchiveSafetyError,
    );

    // Depth limit
    const deepZip = path.join(dir, "deep.zip");
    await fs.writeFile(
      deepZip,
      buildZip([{ name: "a/b/c/d/e/f/g/file.txt", content: "ok" }]),
    );
    await expect(inspectArchive(deepZip, DEFAULT_LIMITS)).rejects.toThrow(
      ArchiveSafetyError,
    );

    // Entry count limit
    const manyZip = path.join(dir, "many.zip");
    await fs.writeFile(
      manyZip,
      buildZip(
        Array.from({ length: 5 }, (_, i) => ({
          name: `f${i}.txt`,
          content: "x",
        })),
      ),
    );
    await expect(
      inspectArchive(manyZip, {
        ...DEFAULT_LIMITS,
        INGEST_ARCHIVE_MAX_ENTRIES: 3,
      }),
    ).rejects.toThrow(ArchiveSafetyError);
  });

  it("reads valid deflated ZIP entries and enforces declared-size / CRC integrity", async () => {
    const dir = await makeTempDir();
    const goodZip = path.join(dir, "good.zip");
    await fs.writeFile(
      goodZip,
      buildZip([{ name: "hello.txt", content: "hello feylore", method: 8 }]),
    );
    const entries = await inspectArchive(goodZip, DEFAULT_LIMITS);
    expect(entries).toHaveLength(1);
    expect(await readArchiveEntry(goodZip, entries[0]!)).toBe("hello feylore");

    const liedSizeZip = path.join(dir, "lied.zip");
    await fs.writeFile(
      liedSizeZip,
      buildZip([
        {
          name: "lied.txt",
          content: "1234567890",
          method: 8,
          declaredSize: 3,
        },
      ]),
    );
    const liedEntries = await inspectArchive(liedSizeZip, DEFAULT_LIMITS);
    await expect(
      readArchiveEntry(liedSizeZip, liedEntries[0]!),
    ).rejects.toThrow(ArchiveSafetyError);
  });

  it("validates PDF signature/trailer, rejects FB2 & ComicInfo DOCTYPE/XXE, and validates audio/video headers", async () => {
    const dir = await makeTempDir();

    const badPdf = path.join(dir, "fake.pdf");
    await fs.writeFile(badPdf, "not a pdf");
    await expect(
      inspectPublication(badPdf, "fake.pdf", DEFAULT_LIMITS),
    ).rejects.toThrow(ArchiveSafetyError);

    const goodPdf = path.join(dir, "good.pdf");
    await fs.writeFile(goodPdf, "%PDF-1.7\n1 0 obj\n<<>>\nendobj\n%%EOF\n");
    const pdfRes = await inspectPublication(
      goodPdf,
      "good.pdf",
      DEFAULT_LIMITS,
    );
    expect(pdfRes.format).toBe("pdf");
    expect(pdfRes.mediaType).toBe("application/pdf");

    const xxeFb2 = path.join(dir, "xxe.fb2");
    await fs.writeFile(
      xxeFb2,
      `<?xml version="1.0"?><!DOCTYPE foo [<!ENTITY xxe SYSTEM "file:///etc/passwd">]><FictionBook xmlns="http://www.gribuser.ru/xml/fictionbook/2.0"/>`,
    );
    await expect(
      extractFb2(xxeFb2, new AbortController().signal),
    ).rejects.toThrow(ArchiveSafetyError);

    expect(() =>
      parseComicInfo(
        `<!DOCTYPE ComicInfo [<!ENTITY a "b">]><ComicInfo><Title>Test</Title></ComicInfo>`,
        "issue.cbz",
      ),
    ).toThrow(ArchiveSafetyError);

    const comicInfo = parseComicInfo(
      `<ComicInfo><Series>Example</Series><Number>Annual 1</Number><Volume>2</Volume><Count>12</Count><AlternateCount>8</AlternateCount><AlternateSeries>Example Alt</AlternateSeries><AlternateNumber>12A</AlternateNumber><SeriesGroup>Example Universe</SeriesGroup><Writer>A. Writer, B. Writer</Writer><StoryArc>First, Second</StoryArc><StoryArcNumber>2, 4</StoryArcNumber><Characters>Hero, Villain</Characters><Teams>Team A</Teams><Locations>City</Locations><MainCharacterOrTeam>Hero</MainCharacterOrTeam><Tags>Signed, Variant</Tags><Notes>Preserve these notes</Notes><Review>Review text</Review><CommunityRating>8.25</CommunityRating><PageCount>24</PageCount><AgeRating>Teen</AgeRating><Pages><Page Image="0" Type="FrontCover" ImageSize="3000" ImageWidth="600" ImageHeight="900"/><Page Image="12" Type="Story" Bookmark="Chapter 1"/></Pages></ComicInfo>`,
      "example.cbz",
    );
    expect(comicInfo.series).toBe("Example");
    expect(comicInfo.issueSortKey).toBeDefined();
    expect(comicInfo.authors).toEqual(["A. Writer", "B. Writer"]);
    expect(comicInfo.creatorCredits).toContainEqual({
      name: "A. Writer",
      role: "writer",
    });
    expect(comicInfo.storyArcs).toEqual(["First", "Second"]);
    expect(comicInfo.storyArcNumbers).toEqual(["2", "4"]);
    expect(comicInfo.count).toBe(12);
    expect(comicInfo.alternateSeriesCount).toBe(8);
    expect(comicInfo.alternateSeries).toBe("Example Alt");
    expect(comicInfo.alternateNumber).toBe("12A");
    expect(comicInfo.seriesGroup).toBe("Example Universe");
    expect(comicInfo.characters).toEqual(["Hero", "Villain"]);
    expect(comicInfo.teams).toEqual(["Team A"]);
    expect(comicInfo.locations).toEqual(["City"]);
    expect(comicInfo.mainCharacterOrTeam).toBe("Hero");
    expect(comicInfo.tags).toEqual(["Signed", "Variant"]);
    expect(comicInfo.notes).toBe("Preserve these notes");
    expect(comicInfo.review).toBe("Review text");
    expect(comicInfo.communityRating).toBe(8.25);
    expect(comicInfo.pageCount).toBe(24);
    expect(comicInfo.pages).toEqual([
      {
        image: 0,
        imageSize: 3000,
        imageWidth: 600,
        imageHeight: 900,
        type: "FrontCover",
        bookmark: undefined,
      },
      {
        image: 12,
        imageSize: undefined,
        imageWidth: undefined,
        imageHeight: undefined,
        type: "Story",
        bookmark: "Chapter 1",
      },
    ]);

    const badMp3 = path.join(dir, "fake.mp3");
    await fs.writeFile(badMp3, "PLAIN TEXT NOT AUDIO DATA");
    await expect(inspectAudio(badMp3, "fake.mp3", "music")).rejects.toThrow(
      ArchiveSafetyError,
    );

    const badMp4 = path.join(dir, "fake.mp4");
    await fs.writeFile(badMp4, "NOT AN MP4 CONTAINER");
    await expect(
      inspectVideo(badMp4, "fake.mp4", "movies", new AbortController().signal),
    ).rejects.toThrow(ArchiveSafetyError);

    expect(parseMovieFilename("Arrival (2016).mkv")).toEqual({
      title: "Arrival",
      year: "2016",
    });
  });

  it("validates and safely renders destination path templates", () => {
    expect(validateDestinationTemplate("../escape/{title}.{ext}").valid).toBe(
      false,
    );
    expect(
      validateDestinationTemplate("{unknownToken}/{title}.{ext}").valid,
    ).toBe(false);
    expect(
      renderDestinationTemplate("{author}/{title}/{title}.{ext}", {
        author: "Ursula K. Le Guin",
        title: "Earthsea: A Wizard",
        ext: ".epub",
      }),
    ).toBe("Ursula K. Le Guin/Earthsea A Wizard/Earthsea A Wizard.epub");
  });
});
