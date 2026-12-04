import fs from "node:fs/promises";
import path from "node:path";
import { crc32 } from "node:zlib";
import type { ArchiveEntry } from "../archive.js";

export type EmbeddedArtwork =
  | { outcome: "completed"; entry: ArchiveEntry; mediaType: string }
  | { outcome: "skipped" | "unavailable"; reason: string };
const MAX_ARTWORK = 8 * 1024 * 1024,
  MAX_METADATA = 16 * 1024 * 1024,
  MAX_ENTRIES = 10000;
class ArtworkLimit extends Error {}
const syncsafe = (b: Buffer, offset: number) => {
  if (b.subarray(offset, offset + 4).some((v) => v > 127))
    throw new ArtworkLimit();
  return (
    b[offset]! * 2097152 +
    b[offset + 1]! * 16384 +
    b[offset + 2]! * 128 +
    b[offset + 3]!
  );
};

/** Bounded byte ranges, not decoded images or whole audio buffers. The core
 * artifact extractor verifies the range CRC while materializing owned staging. */
export async function readEmbeddedAudioArtwork(
  file: string,
  filename: string,
  signal: AbortSignal,
): Promise<EmbeddedArtwork> {
  const handle = await fs.open(file, "r");
  const size = (await handle.stat()).size;
  async function read(offset: number, length: number) {
    signal.throwIfAborted();
    if (
      !Number.isSafeInteger(offset) ||
      offset < 0 ||
      length < 0 ||
      length > MAX_METADATA ||
      offset + length > size
    )
      throw new ArtworkLimit();
    const data = Buffer.alloc(length);
    const result = await handle.read(data, 0, length, offset);
    if (result.bytesRead !== length) throw new ArtworkLimit();
    return data;
  }
  async function picture(
    offset: number,
    length: number,
  ): Promise<EmbeddedArtwork> {
    if (length < 12 || length > MAX_ARTWORK)
      return { outcome: "unavailable", reason: "embedded_artwork_size_limit" };
    const data = await read(offset, length);
    const extension = data
      .subarray(0, 8)
      .equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))
      ? "png"
      : data[0] === 255 && data[1] === 216 && data[2] === 255
        ? "jpg"
        : data.toString("ascii", 0, 4) === "RIFF" &&
            data.toString("ascii", 8, 12) === "WEBP"
          ? "webp"
          : null;
    if (!extension)
      return {
        outcome: "unavailable",
        reason: "embedded_artwork_format_unavailable",
      };
    return {
      outcome: "completed",
      mediaType: extension === "jpg" ? "image/jpeg" : `image/${extension}`,
      entry: {
        name: `embedded-cover.${extension}`,
        offset,
        size: length,
        compressed: length,
        method: 0,
        crc: crc32(data),
      },
    };
  }
  async function id3(start = 0): Promise<EmbeddedArtwork> {
    const header = await read(start, 10);
    if (header.toString("ascii", 0, 3) !== "ID3")
      return { outcome: "skipped", reason: "embedded_artwork_absent" };
    const version = header[3]!,
      length = syncsafe(header, 6),
      end = start + 10 + length;
    if (![3, 4].includes(version) || header[5]! & 0x80)
      return {
        outcome: "unavailable",
        reason: "embedded_artwork_tag_encoding_unavailable",
      };
    if (length > MAX_METADATA || end > size) throw new ArtworkLimit();
    let offset = start + 10,
      count = 0,
      fallback: EmbeddedArtwork | undefined;
    if (header[5]! & 0x40) {
      const extra = await read(offset, 4);
      offset += version === 4 ? syncsafe(extra, 0) : extra.readUInt32BE() + 4;
    }
    while (offset + 10 <= end) {
      if (++count > MAX_ENTRIES) throw new ArtworkLimit();
      const frame = await read(offset, 10),
        id = frame.toString("ascii", 0, 4);
      if (frame[0] === 0) break;
      const length = version === 4 ? syncsafe(frame, 4) : frame.readUInt32BE(4),
        payload = offset + 10;
      if (!/^[A-Z0-9]{4}$/.test(id) || payload + length > end)
        throw new ArtworkLimit();
      offset = payload + length;
      if (id !== "APIC") continue;
      if (
        frame.readUInt16BE(8) & (version === 4 ? 0x4f : 0xe0) ||
        length > MAX_ARTWORK + 4096
      ) {
        fallback ??= {
          outcome: "unavailable",
          reason: "embedded_artwork_frame_unavailable",
        };
        continue;
      }
      const data = await read(payload, length),
        encoding = data[0];
      if (encoding === undefined || encoding > 3) throw new ArtworkLimit();
      const mimeEnd = data.indexOf(0, 1);
      if (mimeEnd < 0 || mimeEnd > 256 || mimeEnd + 2 > length)
        throw new ArtworkLimit();
      const type = data[mimeEnd + 1];
      let cursor = mimeEnd + 2;
      if (encoding === 1 || encoding === 2) {
        while (
          cursor + 1 < length &&
          (data[cursor] !== 0 || data[cursor + 1] !== 0)
        )
          cursor += 2;
        cursor += 2;
      } else {
        const end = data.indexOf(0, cursor);
        if (end < 0) throw new ArtworkLimit();
        cursor = end + 1;
      }
      const found = await picture(payload + cursor, length - cursor);
      if (type === 3 && found.outcome === "completed") return found;
      fallback ??= found;
    }
    return (
      fallback ?? { outcome: "skipped", reason: "embedded_artwork_absent" }
    );
  }
  async function flac(): Promise<EmbeddedArtwork> {
    let offset = 4,
      total = 0,
      count = 0,
      fallback: EmbeddedArtwork | undefined;
    while (offset + 4 <= size) {
      if (++count > MAX_ENTRIES) throw new ArtworkLimit();
      const header = await read(offset, 4),
        length = header.readUIntBE(1, 3),
        payload = offset + 4;
      total += length + 4;
      if (total > MAX_METADATA || payload + length > size)
        throw new ArtworkLimit();
      if ((header[0]! & 127) === 6 && length <= MAX_ARTWORK + 65536) {
        const data = await read(payload, length),
          type = data.readUInt32BE(0);
        let cursor = 4;
        for (let i = 0; i < 2; i++) {
          if (cursor + 4 > length) throw new ArtworkLimit();
          const n = data.readUInt32BE(cursor);
          cursor += 4 + n;
          if (cursor > length) throw new ArtworkLimit();
        }
        cursor += 16;
        if (cursor + 4 > length) throw new ArtworkLimit();
        const n = data.readUInt32BE(cursor);
        cursor += 4;
        if (cursor + n > length) throw new ArtworkLimit();
        const found = await picture(payload + cursor, n);
        if (type === 3 && found.outcome === "completed") return found;
        fallback ??= found;
      }
      offset = payload + length;
      if (header[0]! & 128) break;
    }
    return (
      fallback ?? { outcome: "skipped", reason: "embedded_artwork_absent" }
    );
  }
  let boxes = 0;
  async function mp4(
    start: number,
    end: number,
    depth = 0,
    inCover = false,
  ): Promise<EmbeddedArtwork | undefined> {
    if (depth > 6) throw new ArtworkLimit();
    for (let offset = start; offset + 8 <= end;) {
      if (++boxes > MAX_ENTRIES) throw new ArtworkLimit();
      const header = await read(offset, 8),
        kind = header.toString("ascii", 4, 8);
      let length = header.readUInt32BE(),
        head = 8;
      if (length === 1) {
        const n = (await read(offset + 8, 8)).readBigUInt64BE();
        if (n > BigInt(Number.MAX_SAFE_INTEGER)) throw new ArtworkLimit();
        length = Number(n);
        head = 16;
      }
      if (length === 0) length = end - offset;
      if (length < head || offset + length > end) throw new ArtworkLimit();
      if (inCover && kind === "data")
        return picture(offset + head + 8, length - head - 8);
      if (["moov", "udta", "meta", "ilst", "covr"].includes(kind)) {
        const found = await mp4(
          offset + head + (kind === "meta" ? 4 : 0),
          offset + length,
          depth + 1,
          kind === "covr",
        );
        if (found) return found;
      }
      offset += length;
    }
  }
  try {
    const extension = path.extname(filename).toLowerCase();
    if ([".mp3", ".aac"].includes(extension)) return await id3();
    if (extension === ".flac") return await flac();
    if ([".m4a", ".m4b"].includes(extension))
      return (
        (await mp4(0, size)) ?? {
          outcome: "skipped",
          reason: "embedded_artwork_absent",
        }
      );
    if (extension === ".wav") {
      let offset = 12,
        count = 0;
      while (offset + 8 <= size) {
        if (++count > MAX_ENTRIES) throw new ArtworkLimit();
        const h = await read(offset, 8),
          n = h.readUInt32LE(4);
        if (offset + 8 + n > size) throw new ArtworkLimit();
        if (h.toString("ascii", 0, 4).toLowerCase() === "id3 ")
          return await id3(offset + 8);
        offset += 8 + n + (n % 2);
      }
      return { outcome: "skipped", reason: "embedded_artwork_absent" };
    }
    return {
      outcome: "unavailable",
      reason: "embedded_artwork_container_unavailable",
    };
  } catch (error) {
    signal.throwIfAborted();
    if (error instanceof ArtworkLimit || error instanceof RangeError)
      return {
        outcome: "unavailable",
        reason: "embedded_artwork_metadata_limit",
      };
    throw error;
  } finally {
    await handle.close();
  }
}
