import fs from "node:fs/promises";
import path from "node:path";
import type { AppConfig } from "../../config.js";
import {
  ArchiveSafetyError,
  inspectArchive,
  type ArchiveEntry,
} from "./archive.js";

export type PublicationFormat =
  "epub" | "pdf" | "cbz" | "cbr" | "cb7" | "mobi" | "azw" | "azw3" | "fb2";
export { PublicationCapabilityUnavailableError } from "./archive-errors.js";

/** Classification only: full rendering/conformance is a separate capability. */
export async function inspectPublication(
  file: string,
  filename: string,
  config: AppConfig,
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
    const entries = await inspectArchive(file, config, {
      signal,
      ...(format === "cbr"
        ? { format: "rar" as const }
        : format === "cb7"
          ? { format: "7z" as const }
          : {}),
    });
    if (comic && !entries.some((e) => /\.(png|jpe?g|webp)$/i.test(e.name)))
      throw new ArchiveSafetyError("Comic archive has no supported pages");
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
      if (size > 8 * 1024 * 1024)
        throw new ArchiveSafetyError("FB2 XML size limit");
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
      )
        throw new ArchiveSafetyError("Invalid PDF signature or trailer");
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
      )
        throw new ArchiveSafetyError("Invalid Palm publication header");
      const records = Buffer.alloc(count * 8);
      await handle.read(records, 0, records.length, 78);
      let previous = first - 1;
      for (let i = 0; i < count; i++) {
        const offset = records.readUInt32BE(i * 8);
        if (offset <= previous || offset >= size)
          throw new ArchiveSafetyError("Invalid Palm record offsets");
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
      )
        throw new ArchiveSafetyError("Missing MOBI record");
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
