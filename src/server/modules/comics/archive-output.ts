import fs from "node:fs/promises";
import { Readable, PassThrough } from "node:stream";
import { createHash } from "node:crypto";
import JSZip from "jszip";
import type { AppConfig } from "../../config.js";
import { ValidationError } from "../../../shared/errors.js";
import {
  archiveEntryChunks,
  inspectArchive,
  readArchiveEntryBuffer,
  hashArchiveEntry,
  type ArchiveEntry,
} from "../media-extraction/archive.js";
import { mergeComicInfoXml, serializeComicInfoXml } from "./comicinfo-xml.js";
import { pageIndexFor } from "./page-layout.js";

export async function archiveContents(
  path: string,
  format: string,
  config: AppConfig,
) {
  if (!["cbz", "cb7", "cbr"].includes(format))
    throw new ValidationError("Unsupported comic archive");
  const entries = await inspectArchive(path, config, {
    publicationMembers: true,
    format: format === "cb7" ? "7z" : format === "cbr" ? "rar" : undefined,
  });
  const { revision, images } = pageIndexFor(entries);
  if (!images.length) throw new ValidationError("No comic pages found");
  return { entries, revision, images };
}

export async function portableXml(
  path: string,
  entries: ArchiveEntry[],
  metadata: Record<string, unknown>,
) {
  const matches = entries.filter((e) => /(^|\/)comicinfo\.xml$/i.test(e.name));
  if (matches.length > 1)
    throw new ValidationError(
      "Multiple ComicInfo documents require manual review",
    );
  const entry = matches[0];
  try {
    const original = entry
      ? new TextDecoder("utf-8", { fatal: true }).decode(
          await readArchiveEntryBuffer(path, entry, 2 * 1024 * 1024),
        )
      : undefined;
    if (
      original !== undefined &&
      /<\?xml[^>]*encoding=["'](?!utf-8["'])/i.test(original)
    )
      throw new Error();
    // Keep representation-specific page attributes authoritative over any Work snapshot.
    const xml =
      original === undefined
        ? serializeComicInfoXml(metadata)
        : mergeComicInfoXml(original, { ...metadata, pages: undefined });
    if (Buffer.byteLength(xml) > 2 * 1024 * 1024) throw new Error();
    mergeComicInfoXml(xml, {});
    return { xml, original, name: entry?.name ?? "ComicInfo.xml" };
  } catch {
    throw new ValidationError("ComicInfo must be valid UTF-8 XML under 2 MiB");
  }
}

export async function buildCbz(
  source: string,
  entries: ArchiveEntry[],
  target: string,
  config: AppConfig,
  signal: AbortSignal,
  metadata?: { xml: string; name: string },
) {
  const limit = Math.min(
    config.INGEST_TEMP_MAX_BYTES,
    config.INGEST_ARCHIVE_MAX_BYTES,
    0xfffffffe,
  );
  const estimate = entries.reduce(
    (n, e) => n + e.size + Buffer.byteLength(e.name) * 4 + 200,
    metadata ? Buffer.byteLength(metadata.xml) + 256 : 32,
  );
  if (estimate > limit || entries.length >= 65534)
    throw new ValidationError(
      "Archive exceeds the temporary storage or ZIP limits",
    );
  const zip = new JSZip(),
    expected = new Map<string, string>();
  async function* member(entry: ArchiveEntry) {
    const hash = createHash("sha256");
    for await (const chunk of archiveEntryChunks(source, entry, signal)) {
      hash.update(chunk);
      yield chunk;
    }
    expected.set(entry.name, hash.digest("hex"));
  }
  for (const entry of entries) {
    if (entry.name === metadata?.name) continue;
    zip.file(entry.name, Readable.from(member(entry)), {
      createFolders: false,
      binary: true,
    });
  }
  if (metadata) {
    zip.file(metadata.name, metadata.xml, { createFolders: false });
    expected.set(
      metadata.name,
      createHash("sha256").update(metadata.xml).digest("hex"),
    );
  }
  const handle = await fs.open(target, "wx", 0o600);
  const zipStream = zip.generateNodeStream({
    streamFiles: true,
    compression: "STORE",
  }) as Readable;
  const stream = new PassThrough();
  zipStream.on("error", (error) => stream.destroy(error)).pipe(stream);
  let bytes = 0;
  try {
    for await (const chunk of stream) {
      signal.throwIfAborted();
      bytes += chunk.length;
      if (bytes > limit) throw new ValidationError("CBZ output too large");
      await handle.writeFile(chunk);
    }
    await handle.sync();
  } finally {
    zipStream.destroy();
    stream.destroy();
    await handle.close();
  }
  const result = await archiveContents(target, "cbz", config);
  if (result.entries.length !== expected.size)
    throw new ValidationError("Incomplete CBZ output");
  for (const entry of result.entries) {
    if (
      (await hashArchiveEntry(target, entry, signal)) !==
      expected.get(entry.name)
    )
      throw new ValidationError("Archive member verification failed");
  }
  return result;
}
