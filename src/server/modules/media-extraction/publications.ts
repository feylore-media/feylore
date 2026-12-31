import fs from "node:fs/promises";
import { createReadStream } from "node:fs";
import path from "node:path";
import { DOMParser } from "@xmldom/xmldom";
import { normalizeRelativePath } from "../../security/paths.js";
import { titleFromPath } from "../../../shared/subject.js";
import { parseComicNumber } from "../../../shared/comic-number.js";
import {
  parseOpf,
  type EpubOpfBibliographic,
} from "../metadata/extractors/epub-opf.js";
import {
  ArchiveSafetyError,
  inspectArchive,
  readArchiveEntry,
  readArchiveEntryBuffer,
  verifyArchiveEntries,
  type ArchiveEntry,
  type ArchiveLimits,
} from "./archive.js";

export type PublicationFormat =
  "epub" | "pdf" | "cbz" | "cbr" | "cb7" | "mobi" | "azw" | "azw3" | "fb2";

export { PublicationCapabilityUnavailableError } from "./errors.js";

const MAX_XML_BYTES = 8 * 1024 * 1024;
const MAX_COVER_BYTES = 8 * 1024 * 1024;

export async function inspectPublication(
  file: string,
  filename: string,
  limits: ArchiveLimits,
  signal = new AbortController().signal,
): Promise<{
  format: PublicationFormat;
  module: "books" | "comics";
  mediaType: string;
  entries?: ArchiveEntry[];
}> {
  const format = path.extname(filename).slice(1).toLowerCase();
  if (["epub", "cbz", "cbr", "cb7"].includes(format)) {
    const comic = format !== "epub";
    const entries = await inspectArchive(file, limits, {
      signal,
      ...(format === "cbr"
        ? { format: "rar" as const }
        : format === "cb7"
          ? { format: "7z" as const }
          : {}),
    });
    if (comic && !entries.some((e) => /\.(png|jpe?g|webp)$/i.test(e.name))) {
      throw new ArchiveSafetyError("Comic archive has no supported pages");
    }
    return {
      format: format as PublicationFormat,
      module: comic ? "comics" : "books",
      mediaType: comic
        ? format === "cbr"
          ? "application/vnd.comicbook-rar"
          : format === "cb7"
            ? "application/x-cb7"
            : "application/vnd.comicbook+zip"
        : "application/epub+zip",
      entries,
    };
  }
  const handle = await fs.open(file, "r");
  try {
    const { size } = await handle.stat();
    const header = Buffer.alloc(96);
    await handle.read(header, 0, header.length, 0);
    if (format === "fb2") {
      if (size > MAX_XML_BYTES) {
        throw new ArchiveSafetyError("FB2 XML size limit");
      }
      return {
        format,
        module: "books",
        mediaType: "application/x-fictionbook+xml",
      };
    }
    if (format === "pdf") {
      const tail = Buffer.alloc(Math.min(size, 1024));
      await handle.read(tail, 0, tail.length, size - tail.length);
      if (
        !/^%PDF-[12]\.\d/.test(header.toString("ascii")) ||
        !/%%EOF\s*$/.test(tail.toString("ascii"))
      ) {
        throw new ArchiveSafetyError("Invalid PDF signature or trailer");
      }
      return { format, module: "books", mediaType: "application/pdf" };
    }
    if (format === "mobi" || format === "azw" || format === "azw3") {
      const count = header.readUInt16BE(76);
      const first = header.readUInt32BE(78);
      if (
        size < 96 ||
        header.toString("ascii", 60, 68) !== "BOOKMOBI" ||
        count < 2 ||
        first < 78 + count * 8 ||
        first + 24 > size
      ) {
        throw new ArchiveSafetyError("Invalid Palm publication header");
      }
      const records = Buffer.alloc(count * 8);
      await handle.read(records, 0, records.length, 78);
      let previous = first - 1;
      for (let i = 0; i < count; i++) {
        const offset = records.readUInt32BE(i * 8);
        if (offset <= previous || offset >= size) {
          throw new ArchiveSafetyError("Invalid Palm record offsets");
        }
        previous = offset;
      }
      const mobi = Buffer.alloc(132);
      await handle.read(mobi, 0, mobi.length, first);
      const headerSize = mobi.readUInt32BE(20);
      if (
        mobi.toString("ascii", 16, 20) !== "MOBI" ||
        headerSize < 116 ||
        first + 16 + headerSize > records.readUInt32BE(8) ||
        ![1, 2].includes(mobi.readUInt16BE(0)) ||
        !mobi.readUInt32BE(4) ||
        !mobi.readUInt16BE(8) ||
        mobi.readUInt16BE(8) >= count ||
        ![1252, 65001].includes(mobi.readUInt32BE(28)) ||
        ![6, 8].includes(mobi.readUInt32BE(36))
      ) {
        throw new ArchiveSafetyError("Missing MOBI record");
      }
      return {
        format,
        module: "books",
        mediaType: "application/x-mobipocket-ebook",
      };
    }
    throw new ArchiveSafetyError("Unavailable publication capability");
  } finally {
    await handle.close();
  }
}

/** Extract EPUB OPF metadata & optional cover bytes directly from archive without temp disk writes. */
export async function extractEpubMetadata(
  file: string,
  entries: ArchiveEntry[],
  signal = new AbortController().signal,
  options: { verifyAllEntries?: boolean; extractCover?: boolean } = {},
): Promise<{
  bibliographic: EpubOpfBibliographic;
  opfPath: string;
  coverBytes?: { buffer: Buffer; mediaType: string; href: string };
}> {
  if (options.verifyAllEntries !== false) {
    await verifyArchiveEntries(file, entries, signal);
  }
  const containerEntry = entries.find(
    (e) => e.name === "META-INF/container.xml",
  );
  if (!containerEntry || containerEntry.size > MAX_XML_BYTES) {
    throw new ArchiveSafetyError("Container document size limit");
  }
  const containerXml = await readArchiveEntry(
    file,
    containerEntry,
    MAX_XML_BYTES,
    signal,
  );
  if (/<!DOCTYPE|<!ENTITY/i.test(containerXml)) {
    throw new ArchiveSafetyError("Unsafe container XML");
  }
  const containerDoc = new DOMParser({
    onError() {
      throw new ArchiveSafetyError("Invalid container XML");
    },
  }).parseFromString(containerXml, "text/xml");
  const opfPathRaw = containerDoc
    .getElementsByTagName("rootfile")[0]
    ?.getAttribute("full-path");
  if (!opfPathRaw) throw new ArchiveSafetyError("Missing OPF");
  const opfPath = normalizeRelativePath(opfPathRaw);
  const opfEntry = entries.find((e) => e.name === opfPath);
  if (!opfEntry || opfEntry.size > MAX_XML_BYTES) {
    throw new ArchiveSafetyError("OPF document limit");
  }
  const opfXml = await readArchiveEntry(file, opfEntry, MAX_XML_BYTES, signal);
  if (/<!DOCTYPE|<!ENTITY/i.test(opfXml)) {
    throw new ArchiveSafetyError("Unsafe OPF XML");
  }
  const opfDir =
    path.posix.dirname(opfPath) === "." ? "" : path.posix.dirname(opfPath);
  const parsed = parseOpf(opfXml, opfDir);
  const bibliographic: EpubOpfBibliographic = {
    title: parsed.title,
    subtitle: parsed.subtitle,
    description: parsed.description,
    authors: parsed.authors,
    subjects: parsed.subjects,
    language: parsed.language,
    publisher: parsed.publisher,
    date: parsed.date,
    identifiers: parsed.identifiers,
    cover: parsed.cover,
  };

  let coverBytes:
    { buffer: Buffer; mediaType: string; href: string } | undefined;
  if (options.extractCover !== false && parsed.cover) {
    const coverEntry = entries.find((e) => e.name === parsed.cover!.href);
    if (
      coverEntry &&
      coverEntry.size > 0 &&
      coverEntry.size <= MAX_COVER_BYTES
    ) {
      try {
        const buffer = await readArchiveEntryBuffer(
          file,
          coverEntry,
          MAX_COVER_BYTES,
          signal,
        );
        coverBytes = {
          buffer,
          mediaType: parsed.cover.mediaType,
          href: parsed.cover.href,
        };
      } catch {
        // Non-fatal: missing or unreadable cover does not block registration.
      }
    }
  }

  return { bibliographic, opfPath, coverBytes };
}

export async function extractFb2(file: string, signal: AbortSignal) {
  const buffers: Buffer[] = [];
  let size = 0;
  for await (const chunk of createReadStream(file, { signal })) {
    size += chunk.length;
    if (size > MAX_XML_BYTES) {
      throw new ArchiveSafetyError("FB2 XML size limit");
    }
    buffers.push(chunk as Buffer);
  }
  signal.throwIfAborted();
  const bytes = Buffer.concat(buffers);
  const encoding =
    bytes[0] === 255 && bytes[1] === 254
      ? "utf-16le"
      : bytes[0] === 254 && bytes[1] === 255
        ? "utf-16be"
        : "utf-8";
  let xml: string;
  try {
    xml = new TextDecoder(encoding, { fatal: true }).decode(bytes);
  } catch {
    throw new ArchiveSafetyError("Unsupported FB2 encoding");
  }
  if (/<!DOCTYPE|<!ENTITY/i.test(xml)) {
    throw new ArchiveSafetyError("Unsafe FB2 XML");
  }
  let doc;
  try {
    doc = new DOMParser({
      onError() {
        throw new ArchiveSafetyError("Invalid FB2 XML");
      },
    }).parseFromString(xml, "text/xml");
  } catch {
    throw new ArchiveSafetyError("Invalid FB2 XML");
  }
  const ns = "http://www.gribuser.ru/xml/fictionbook/2.0";
  if (
    doc.documentElement?.localName !== "FictionBook" ||
    doc.documentElement.namespaceURI !== ns ||
    !doc.getElementsByTagNameNS(ns, "body").length
  ) {
    throw new ArchiveSafetyError("Invalid FictionBook publication");
  }
  const info = doc.getElementsByTagNameNS(ns, "title-info")[0];
  const text = (name: string) =>
    info?.getElementsByTagNameNS(ns, name)[0]?.textContent?.trim() || undefined;
  const title = text("book-title");
  if (!title) throw new ArchiveSafetyError("Missing FictionBook title");
  const authors = Array.from(info!.getElementsByTagNameNS(ns, "author"))
    .map((author) => {
      const part = (name: string) =>
        author.getElementsByTagNameNS(ns, name)[0]?.textContent?.trim();
      return (
        [part("first-name"), part("middle-name"), part("last-name")]
          .filter(Boolean)
          .join(" ") || part("nickname")
      );
    })
    .filter((name): name is string => !!name);
  const isbn = doc
    .getElementsByTagNameNS(ns, "publish-info")[0]
    ?.getElementsByTagNameNS(ns, "isbn")[0]
    ?.textContent?.trim();
  return {
    title,
    authors,
    subjects: Array.from(info!.getElementsByTagNameNS(ns, "genre"))
      .map((e) => e.textContent?.trim())
      .filter((s): s is string => !!s),
    language: text("lang"),
    description: text("annotation"),
    identifiers: isbn ? [{ scheme: "isbn", value: isbn }] : [],
    provenance: "embedded.fb2" as const,
  };
}

export function parseComicInfo(xml: string, filename: string) {
  if (
    Buffer.byteLength(xml) > MAX_XML_BYTES ||
    /<!DOCTYPE|<!ENTITY/i.test(xml)
  ) {
    throw new ArchiveSafetyError("Unsafe ComicInfo XML");
  }
  const doc = new DOMParser({
    onError() {
      throw new ArchiveSafetyError("Invalid ComicInfo XML");
    },
  }).parseFromString(xml, "text/xml");
  if (doc.documentElement?.tagName !== "ComicInfo") {
    throw new ArchiveSafetyError("Missing ComicInfo root");
  }
  const text = (name: string) =>
    doc.documentElement!.getElementsByTagName(name)[0]?.textContent?.trim() ||
    undefined;
  const list = (name: string) =>
    (text(name) ?? "")
      .split(",")
      .map((value) => value.trim())
      .filter(Boolean);
  const number = text("Number");
  const ageRating = text("AgeRating");
  const integer = (name: string) => {
    const value = text(name);
    return value && /^\d+$/.test(value) ? Number(value) : undefined;
  };
  const ratingText = text("CommunityRating");
  const communityRating =
    ratingText && /^\d+(?:\.\d+)?$/.test(ratingText)
      ? Number(ratingText)
      : undefined;
  const countValue = text("PageCount");
  const pageCount =
    countValue && /^\d+$/.test(countValue) ? Number(countValue) : undefined;
  const creatorRoles = [
    "Writer",
    "Penciller",
    "Inker",
    "Colorist",
    "Letterer",
    "CoverArtist",
    "Editor",
    "Translator",
  ] as const;
  const creatorCredits = creatorRoles.flatMap((role) =>
    list(role).map((name) => ({ name, role: role.toLocaleLowerCase("en") })),
  );
  const pages = Array.from(doc.documentElement!.getElementsByTagName("Page"))
    .map((page) => {
      const pageNumber = page.getAttribute("Image");
      const numericAttribute = (name: string) => {
        const value = page.getAttribute(name);
        return value && /^\d+$/.test(value) ? Number(value) : undefined;
      };
      return {
        image:
          pageNumber && /^\d+$/.test(pageNumber)
            ? Number(pageNumber)
            : undefined,
        imageSize: numericAttribute("ImageSize"),
        imageWidth: numericAttribute("ImageWidth"),
        imageHeight: numericAttribute("ImageHeight"),
        type: page.getAttribute("Type") ?? undefined,
        bookmark: page.getAttribute("Bookmark") ?? undefined,
      };
    })
    .filter(
      (page) =>
        page.image !== undefined ||
        page.type ||
        page.bookmark ||
        page.imageSize !== undefined ||
        page.imageWidth !== undefined ||
        page.imageHeight !== undefined,
    );
  return {
    title: text("Title") ?? titleFromPath(filename),
    authors: creatorCredits.map((credit) => credit.name),
    creatorCredits,
    subjects: list("Genre"),
    series: text("Series"),
    seriesNumber: number,
    issueSortKey: number ? parseComicNumber(number).sortKey : undefined,
    volume: text("Volume"),
    count: integer("Count"),
    alternateSeriesCount: integer("AlternateCount"),
    alternateSeries: text("AlternateSeries"),
    alternateNumber: text("AlternateNumber"),
    seriesGroup: text("SeriesGroup"),
    year: text("Year"),
    month: text("Month"),
    day: text("Day"),
    publisher: text("Publisher"),
    imprint: text("Imprint"),
    description: text("Summary"),
    language: text("LanguageISO"),
    identifiers: text("GTIN") ? [{ scheme: "isbn", value: text("GTIN")! }] : [],
    ageRating,
    format: text("Format"),
    manga: text("Manga"),
    blackAndWhite: text("BlackAndWhite"),
    pageCount,
    pages,
    storyArcs: list("StoryArc"),
    storyArcNumbers: list("StoryArcNumber"),
    teams: list("Teams"),
    locations: list("Locations"),
    characters: list("Characters"),
    mainCharacterOrTeam: text("MainCharacterOrTeam"),
    notes: text("Notes"),
    review: text("Review"),
    communityRating,
    tags: list("Tags"),
    web: text("Web"),
    scanInformation: text("ScanInformation"),
    provenance: "embedded.comicinfo" as const,
  };
}

export async function extractComicMetadata(
  file: string,
  filename: string,
  entries: ArchiveEntry[],
  signal = new AbortController().signal,
) {
  const comicInfo = entries.find(
    (e) => e.name.toLowerCase() === "comicinfo.xml",
  );
  let meta: ReturnType<typeof parseComicInfo> = {
    title: titleFromPath(filename),
    authors: [],
    creatorCredits: [],
    subjects: [],
    series: undefined,
    seriesNumber: undefined,
    issueSortKey: undefined,
    volume: undefined,
    count: undefined,
    alternateSeriesCount: undefined,
    alternateSeries: undefined,
    alternateNumber: undefined,
    seriesGroup: undefined,
    year: undefined,
    month: undefined,
    day: undefined,
    publisher: undefined,
    imprint: undefined,
    description: undefined,
    language: undefined,
    identifiers: [],
    ageRating: undefined,
    format: undefined,
    manga: undefined,
    blackAndWhite: undefined,
    pageCount: undefined,
    pages: [],
    storyArcs: [],
    storyArcNumbers: [],
    teams: [],
    locations: [],
    characters: [],
    mainCharacterOrTeam: undefined,
    notes: undefined,
    review: undefined,
    communityRating: undefined,
    tags: [],
    web: undefined,
    scanInformation: undefined,
    provenance: "embedded.comicinfo",
  };
  if (comicInfo) {
    const xml = await readArchiveEntry(file, comicInfo, MAX_XML_BYTES, signal);
    meta = parseComicInfo(xml, filename);
  }
  const firstImage = [...entries]
    .filter((e) => /\.(png|jpe?g|webp|avif)$/i.test(e.name))
    .sort((a, b) => a.name.localeCompare(b.name))[0];
  let coverBytes:
    { buffer: Buffer; mediaType: string; href: string } | undefined;
  if (firstImage && firstImage.size > 0 && firstImage.size <= MAX_COVER_BYTES) {
    try {
      const ext = path.extname(firstImage.name).slice(1).toLowerCase();
      coverBytes = {
        buffer: await readArchiveEntryBuffer(
          file,
          firstImage,
          MAX_COVER_BYTES,
          signal,
        ),
        mediaType:
          ext === "jpg" || ext === "jpeg" ? "image/jpeg" : `image/${ext}`,
        href: firstImage.name,
      };
    } catch {
      // Non-fatal
    }
  }
  return { ...meta, comicInfoJson: comicInfo ? meta : undefined, coverBytes };
}
