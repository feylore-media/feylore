import fs from "node:fs/promises";
import { createReadStream } from "node:fs";
import { createInflateRaw, crc32 } from "node:zlib";
import { createHash } from "node:crypto";
import path from "node:path";
import type { AppConfig } from "../../config.js";
import { normalizeRelativePath } from "../../security/paths.js";
import { ArchiveSafetyError } from "./errors.js";
import { inspectNativeArchive, nativeArchiveChunks } from "./archive-reader.js";

export { ArchiveSafetyError } from "./errors.js";

export interface ArchiveEntry {
  name: string;
  size: number;
  compressed: number;
  offset: number;
  crc: number;
  method: number;
  reader?: "rar" | "7z";
  readerVersion?: string;
}

export type ArchiveLimits = Pick<
  AppConfig,
  | "INGEST_ARCHIVE_MAX_BYTES"
  | "INGEST_ARCHIVE_MAX_ENTRIES"
  | "INGEST_ARCHIVE_MAX_DEPTH"
  | "INGEST_ARCHIVE_MAX_EXPANDED_BYTES"
  | "INGEST_TEMP_MAX_BYTES"
>;

const unsafe = (message: string): never => {
  throw new ArchiveSafetyError(message);
};

/** Inspect bounded native entries or ZIP central directory before reading/extracting. */
export async function inspectArchive(
  file: string,
  config: ArchiveLimits,
  options: {
    publicationMembers?: boolean;
    format?: "rar" | "7z";
    signal?: AbortSignal;
  } = {},
): Promise<ArchiveEntry[]> {
  if (options.format) {
    return validateNativeEntries(
      await inspectNativeArchive(
        file,
        options.format,
        config,
        options.signal ?? new AbortController().signal,
      ),
      config,
      options.publicationMembers,
    );
  }
  const handle = await fs.open(file, "r");
  try {
    const stat = await handle.stat();
    if (stat.size > config.INGEST_ARCHIVE_MAX_BYTES || stat.size < 22) {
      unsafe("Archive size limit");
    }
    const signature = Buffer.alloc(4);
    await handle.read(signature, 0, 4, 0);
    if (signature.readUInt32LE() !== 0x04034b50) {
      unsafe("Invalid archive signature");
    }
    const tail = Buffer.alloc(Math.min(stat.size, 65557));
    await handle.read(tail, 0, tail.length, stat.size - tail.length);
    let eocd = -1;
    for (let i = tail.length - 22; i >= 0; i--) {
      if (
        tail.readUInt32LE(i) === 0x06054b50 &&
        i + 22 + tail.readUInt16LE(i + 20) === tail.length
      ) {
        eocd = i;
        break;
      }
    }
    if (eocd < 0) unsafe("Invalid ZIP directory");
    const count = tail.readUInt16LE(eocd + 10);
    const length = tail.readUInt32LE(eocd + 12);
    const offset = tail.readUInt32LE(eocd + 16);
    if (
      tail.readUInt16LE(eocd + 4) ||
      tail.readUInt16LE(eocd + 6) ||
      tail.readUInt16LE(eocd + 8) !== count ||
      count === 65535 ||
      length === 0xffffffff ||
      offset === 0xffffffff
    ) {
      unsafe("Unsupported ZIP layout");
    }
    if (
      count > config.INGEST_ARCHIVE_MAX_ENTRIES ||
      length > config.INGEST_ARCHIVE_MAX_ENTRIES * 4096 ||
      offset + length !== stat.size - tail.length + eocd
    ) {
      unsafe("Archive directory limit");
    }
    const directory = Buffer.alloc(length);
    await handle.read(directory, 0, length, offset);
    const entries: ArchiveEntry[] = [];
    const names = new Set<string>();
    let cursor = 0;
    let total = 0;
    for (let n = 0; n < count; n++) {
      if (
        cursor + 46 > length ||
        directory.readUInt32LE(cursor) !== 0x02014b50
      ) {
        unsafe("Invalid ZIP entry");
      }
      const flags = directory.readUInt16LE(cursor + 8);
      const method = directory.readUInt16LE(cursor + 10);
      const compressed = directory.readUInt32LE(cursor + 20);
      const size = directory.readUInt32LE(cursor + 24);
      const nl = directory.readUInt16LE(cursor + 28);
      const el = directory.readUInt16LE(cursor + 30);
      const cl = directory.readUInt16LE(cursor + 32);
      const mode = directory.readUInt32LE(cursor + 38) >>> 16;
      const local = directory.readUInt32LE(cursor + 42);
      if (
        cursor + 46 + nl + el + cl > length ||
        nl > 2048 ||
        flags & ~0x808 ||
        ![0, 8].includes(method) ||
        [size, compressed, local].includes(0xffffffff)
      ) {
        unsafe("Unsupported ZIP entry");
      }
      const name = directory
        .subarray(cursor + 46, cursor + 46 + nl)
        .toString("utf8");
      if (
        /[<>"|?*]/.test(name) ||
        /%(?:2e|2f|5c|00)/i.test(name) ||
        name
          .split("/")
          .filter(Boolean)
          .some(
            (p) =>
              /[. ]$/.test(p) ||
              /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(p),
          )
      ) {
        unsafe("Unsafe platform archive path");
      }
      if (
        !name ||
        name.includes("\\") ||
        name.includes("\0") ||
        name.includes(":") ||
        name.startsWith("/") ||
        name.split("/").some((p) => p === ".." || p === ".") ||
        name.split("/").length > config.INGEST_ARCHIVE_MAX_DEPTH
      ) {
        unsafe("Unsafe archive path");
      }
      normalizeRelativePath(name.replace(/\/$/, ""));
      const key = name.normalize("NFC").toLowerCase();
      if (names.has(key)) unsafe("Aliased archive entries");
      names.add(key);
      const kind = mode & 0xf000;
      if (kind && kind !== 0x8000 && kind !== 0x4000) {
        unsafe("Unsafe archive link");
      }
      if (
        /\.(zip|epub|cbz|cbr|cb7|rar|7z|tar|gz|bz2|xz)$/i.test(name) &&
        !(options.publicationMembers && /\.(epub|cbz|cbr|cb7)$/i.test(name))
      ) {
        unsafe("Nested archives are not permitted");
      }
      total += size;
      if (
        total > config.INGEST_ARCHIVE_MAX_EXPANDED_BYTES ||
        size > config.INGEST_TEMP_MAX_BYTES
      ) {
        unsafe("Archive expansion limit");
      }
      const header = Buffer.alloc(30);
      await handle.read(header, 0, 30, local);
      if (
        header.readUInt32LE(0) !== 0x04034b50 ||
        header.readUInt16LE(8) !== method ||
        header.readUInt16LE(6) !== flags
      ) {
        unsafe("Invalid local header");
      }
      const localName = Buffer.alloc(header.readUInt16LE(26));
      await handle.read(localName, 0, localName.length, local + 30);
      if (localName.toString("utf8") !== name) {
        unsafe("Conflicting archive paths");
      }
      const data = local + 30 + localName.length + header.readUInt16LE(28);
      if (data + compressed > offset) unsafe("Invalid archive range");
      if (!name.endsWith("/")) {
        entries.push({
          name,
          size,
          compressed,
          offset: data,
          crc: directory.readUInt32LE(cursor + 16),
          method,
        });
      }
      cursor += 46 + nl + el + cl;
    }
    if (cursor !== length) unsafe("Invalid directory length");
    const files = new Set(
      entries.map((e) => e.name.normalize("NFC").toLowerCase()),
    );
    for (const entry of entries) {
      const parts = entry.name.normalize("NFC").toLowerCase().split("/");
      parts.pop();
      while (parts.length) {
        if (files.has(parts.join("/"))) unsafe("Conflicting archive hierarchy");
        parts.pop();
      }
    }
    return entries;
  } finally {
    await handle.close();
  }
}

function validateNativeEntries(
  entries: ArchiveEntry[],
  config: ArchiveLimits,
  publicationMembers = false,
) {
  const names = new Set<string>();
  const files = new Set<string>();
  let expanded = 0;
  for (const entry of entries) {
    const name = entry.name;
    const canonical = name.replace(/\/$/, "");
    if (
      !name ||
      name.startsWith("@") ||
      /[\\:<>"|?*]/.test(name) ||
      [...name].some((c) => c.charCodeAt(0) < 32 || c.charCodeAt(0) === 127) ||
      /%(?:2e|2f|5c|00)/i.test(name) ||
      name.startsWith("/") ||
      canonical
        .split("/")
        .some(
          (p) =>
            !p ||
            p === "." ||
            p === ".." ||
            /[. ]$/.test(p) ||
            /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(p),
        ) ||
      canonical.split("/").length > config.INGEST_ARCHIVE_MAX_DEPTH
    ) {
      unsafe("Unsafe archive path");
    }
    normalizeRelativePath(canonical);
    const key = canonical.normalize("NFC").toLowerCase();
    if (names.has(key)) unsafe("Aliased archive entries");
    names.add(key);
    if (!name.endsWith("/")) files.add(key);
    if (
      /\.(zip|rar|7z|tar|gz|bz2|xz|epub|cbz|cbr|cb7)$/i.test(canonical) &&
      !(publicationMembers && /\.(epub|cbz|cbr|cb7)$/i.test(canonical))
    ) {
      unsafe("Nested archives are not permitted");
    }
    expanded += entry.size;
    if (
      !Number.isSafeInteger(expanded) ||
      expanded > config.INGEST_ARCHIVE_MAX_EXPANDED_BYTES ||
      entry.size > config.INGEST_TEMP_MAX_BYTES
    ) {
      unsafe("Archive expansion limit");
    }
  }
  for (const name of names) {
    const parts = name.split("/");
    parts.pop();
    while (parts.length) {
      if (files.has(parts.join("/"))) unsafe("Conflicting archive hierarchy");
      parts.pop();
    }
  }
  return entries.filter((e) => !e.name.endsWith("/"));
}

export async function* archiveEntryChunks(
  file: string,
  entry: ArchiveEntry,
  signal: AbortSignal,
) {
  if (entry.reader) {
    let size = 0;
    let crc = 0;
    for await (const data of nativeArchiveChunks(file, entry, signal)) {
      size += data.length;
      crc = crc32(data, crc);
      yield data;
    }
    if (size !== entry.size || crc !== entry.crc) {
      unsafe("Archive integrity failed");
    }
    return;
  }
  if (!entry.compressed) {
    if (entry.size || entry.crc) {
      unsafe("Missing compressed data or invalid CRC");
    }
    return;
  }
  const input = createReadStream(file, {
    start: entry.offset,
    end: entry.offset + entry.compressed - 1,
    signal,
  });
  const output = entry.method === 8 ? input.pipe(createInflateRaw()) : input;
  if (output !== input) input.on("error", (error) => output.destroy(error));
  let size = 0;
  let crc = 0;
  try {
    for await (const data of output) {
      signal.throwIfAborted();
      size += data.length;
      if (size > entry.size) unsafe("Archive expanded beyond declared size");
      crc = crc32(data, crc);
      yield data as Buffer;
    }
    if (size !== entry.size || crc !== entry.crc) {
      unsafe("Archive integrity failed");
    }
  } catch (error) {
    if (
      ["Z_DATA_ERROR", "Z_BUF_ERROR"].includes(
        (error as NodeJS.ErrnoException).code ?? "",
      )
    ) {
      throw new ArchiveSafetyError("Invalid compressed archive");
    }
    throw error;
  } finally {
    input.destroy();
    output.destroy();
  }
}

export async function readArchiveEntryBuffer(
  file: string,
  entry: ArchiveEntry,
  max = 8 * 1024 * 1024,
  signal = new AbortController().signal,
): Promise<Buffer> {
  if (entry.size > max) unsafe("Archive document size limit");
  const buffers: Buffer[] = [];
  for await (const data of archiveEntryChunks(file, entry, signal)) {
    buffers.push(data);
  }
  return Buffer.concat(buffers);
}

export async function readArchiveEntry(
  file: string,
  entry: ArchiveEntry,
  max = 8 * 1024 * 1024,
  signal = new AbortController().signal,
): Promise<string> {
  return (await readArchiveEntryBuffer(file, entry, max, signal)).toString(
    "utf8",
  );
}

export async function hashArchiveEntry(
  file: string,
  entry: ArchiveEntry,
  signal: AbortSignal,
): Promise<string> {
  const hash = createHash("sha256");
  for await (const data of archiveEntryChunks(file, entry, signal)) {
    hash.update(data);
  }
  return hash.digest("hex");
}

export async function verifyArchiveEntries(
  file: string,
  entries: ArchiveEntry[],
  signal: AbortSignal,
): Promise<void> {
  for (const entry of entries) {
    for await (const data of archiveEntryChunks(file, entry, signal)) {
      signal.throwIfAborted();
      void data;
    }
  }
}

/** Extract validated entries into a dedicated isolated temporary directory. */
export async function extractArchiveToTempDir(
  sourceFile: string,
  entries: ArchiveEntry[],
  targetDir: string,
  signal: AbortSignal,
): Promise<
  Array<{
    entry: ArchiveEntry;
    fullPath: string;
    relativePath: string;
    checksum: string;
  }>
> {
  const realRoot = await fs.realpath(targetDir);
  const extracted: Array<{
    entry: ArchiveEntry;
    fullPath: string;
    relativePath: string;
    checksum: string;
  }> = [];

  for (const entry of entries) {
    signal.throwIfAborted();
    const normalized = normalizeRelativePath(entry.name);
    const fullPath = path.resolve(realRoot, normalized);
    if (fullPath !== realRoot && !fullPath.startsWith(realRoot + path.sep)) {
      unsafe("Extraction target escapes isolated directory");
    }
    await fs.mkdir(path.dirname(fullPath), { recursive: true });
    const handle = await fs.open(fullPath, "wx");
    try {
      const hash = createHash("sha256");
      for await (const chunk of archiveEntryChunks(sourceFile, entry, signal)) {
        hash.update(chunk);
        await handle.writeFile(chunk);
      }
      extracted.push({
        entry,
        fullPath,
        relativePath: normalized,
        checksum: hash.digest("hex"),
      });
    } finally {
      await handle.close();
    }
  }
  return extracted;
}
