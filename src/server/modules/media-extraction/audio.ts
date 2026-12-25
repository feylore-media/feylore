import fs from "node:fs/promises";
import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { crc32 } from "node:zlib";
import { parseFile } from "music-metadata";
import { z } from "zod";
import { ArchiveSafetyError } from "./errors.js";
import type { ArchiveEntry } from "./archive.js";
import { titleFromPath } from "../../../shared/subject.js";
import { eligibleFormat } from "../../../shared/media-formats.js";
import { audioTagsFromMetadata } from "../metadata/extractors/audio-tags.js";
import { musicTagsFromMetadata } from "../metadata/extractors/music-tags.js";

const probe = promisify(execFile);
const chapterProbe = z.object({
  format: z.object({ duration: z.coerce.number().finite().positive() }),
  chapters: z
    .array(
      z.object({
        start_time: z.coerce.number().finite(),
        end_time: z.coerce.number().finite(),
        tags: z.object({ title: z.string().max(4096).optional() }).optional(),
      }),
    )
    .max(10000),
});

export type EmbeddedArtwork =
  | { outcome: "completed"; entry: ArchiveEntry; mediaType: string }
  | { outcome: "skipped" | "unavailable"; reason: string };

const MAX_ARTWORK = 8 * 1024 * 1024;
const MAX_METADATA = 16 * 1024 * 1024;
const MAX_ENTRIES = 10000;

class ArtworkLimit extends Error {}

const syncsafe = (b: Buffer, offset: number) => {
  if (b.subarray(offset, offset + 4).some((v) => v > 127)) {
    throw new ArtworkLimit();
  }
  return (
    b[offset]! * 2097152 +
    b[offset + 1]! * 16384 +
    b[offset + 2]! * 128 +
    b[offset + 3]!
  );
};

export async function readMp4Chapters(file: string, signal: AbortSignal) {
  signal.throwIfAborted();
  const { stdout } = await probe(
    "ffprobe",
    [
      "-v",
      "error",
      "-protocol_whitelist",
      "file",
      "-enable_drefs",
      "0",
      "-show_entries",
      "format=duration:chapter=start_time,end_time:chapter_tags=title",
      "-of",
      "json",
      file,
    ],
    { signal, timeout: 20000, maxBuffer: 2 * 1024 * 1024, windowsHide: true },
  );
  signal.throwIfAborted();
  const result = chapterProbe.safeParse(JSON.parse(stdout));
  if (!result.success) {
    throw new ArchiveSafetyError("Invalid MP4 chapter metadata");
  }
  const {
    chapters,
    format: { duration },
  } = result.data;
  const ordered = chapters
    .filter(
      (chapter) =>
        chapter.start_time >= 0 &&
        chapter.start_time < duration &&
        chapter.end_time > chapter.start_time,
    )
    .sort((a, b) => a.start_time - b.start_time)
    .filter(
      (chapter, index, all) =>
        !index || chapter.start_time !== all[index - 1]!.start_time,
    );
  return {
    durationSeconds: duration,
    chapters: ordered.map((chapter, index) => ({
      title: chapter.tags?.title ?? "",
      startSeconds: chapter.start_time,
      endSeconds: Math.min(
        chapter.end_time,
        ordered[index + 1]?.start_time ?? duration,
        duration,
      ),
    })),
  };
}

/** Bounded byte ranges, not decoded images or whole audio buffers. */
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
    ) {
      throw new ArtworkLimit();
    }
    const data = Buffer.alloc(length);
    const result = await handle.read(data, 0, length, offset);
    if (result.bytesRead !== length) throw new ArtworkLimit();
    return data;
  }
  async function picture(
    offset: number,
    length: number,
  ): Promise<EmbeddedArtwork> {
    if (length < 12 || length > MAX_ARTWORK) {
      return { outcome: "unavailable", reason: "embedded_artwork_size_limit" };
    }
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
    if (!extension) {
      return {
        outcome: "unavailable",
        reason: "embedded_artwork_format_unavailable",
      };
    }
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
    if (header.toString("ascii", 0, 3) !== "ID3") {
      return { outcome: "skipped", reason: "embedded_artwork_absent" };
    }
    const version = header[3]!;
    const length = syncsafe(header, 6);
    const end = start + 10 + length;
    if (![3, 4].includes(version) || header[5]! & 0x80) {
      return {
        outcome: "unavailable",
        reason: "embedded_artwork_tag_encoding_unavailable",
      };
    }
    if (length > MAX_METADATA || end > size) throw new ArtworkLimit();
    let offset = start + 10;
    let count = 0;
    let fallback: EmbeddedArtwork | undefined;
    if (header[5]! & 0x40) {
      const extra = await read(offset, 4);
      offset += version === 4 ? syncsafe(extra, 0) : extra.readUInt32BE() + 4;
    }
    while (offset + 10 <= end) {
      if (++count > MAX_ENTRIES) throw new ArtworkLimit();
      const frame = await read(offset, 10);
      const id = frame.toString("ascii", 0, 4);
      if (frame[0] === 0) break;
      const flen = version === 4 ? syncsafe(frame, 4) : frame.readUInt32BE(4);
      const payload = offset + 10;
      if (!/^[A-Z0-9]{4}$/.test(id) || payload + flen > end) {
        throw new ArtworkLimit();
      }
      offset = payload + flen;
      if (id !== "APIC") continue;
      if (
        frame.readUInt16BE(8) & (version === 4 ? 0x4f : 0xe0) ||
        flen > MAX_ARTWORK + 4096
      ) {
        fallback ??= {
          outcome: "unavailable",
          reason: "embedded_artwork_frame_unavailable",
        };
        continue;
      }
      const data = await read(payload, flen);
      const encoding = data[0];
      if (encoding === undefined || encoding > 3) throw new ArtworkLimit();
      const mimeEnd = data.indexOf(0, 1);
      if (mimeEnd < 0 || mimeEnd > 256 || mimeEnd + 2 > flen) {
        throw new ArtworkLimit();
      }
      const type = data[mimeEnd + 1];
      let cursor = mimeEnd + 2;
      if (encoding === 1 || encoding === 2) {
        while (
          cursor + 1 < flen &&
          (data[cursor] !== 0 || data[cursor + 1] !== 0)
        ) {
          cursor += 2;
        }
        cursor += 2;
      } else {
        const descEnd = data.indexOf(0, cursor);
        if (descEnd < 0) throw new ArtworkLimit();
        cursor = descEnd + 1;
      }
      const found = await picture(payload + cursor, flen - cursor);
      if (type === 3 && found.outcome === "completed") return found;
      fallback ??= found;
    }
    return (
      fallback ?? { outcome: "skipped", reason: "embedded_artwork_absent" }
    );
  }
  async function flac(): Promise<EmbeddedArtwork> {
    let offset = 4;
    let total = 0;
    let count = 0;
    let fallback: EmbeddedArtwork | undefined;
    while (offset + 4 <= size) {
      if (++count > MAX_ENTRIES) throw new ArtworkLimit();
      const header = await read(offset, 4);
      const length = header.readUIntBE(1, 3);
      const payload = offset + 4;
      total += length + 4;
      if (total > MAX_METADATA || payload + length > size) {
        throw new ArtworkLimit();
      }
      if ((header[0]! & 127) === 6 && length <= MAX_ARTWORK + 65536) {
        const data = await read(payload, length);
        const type = data.readUInt32BE(0);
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
    for (let offset = start; offset + 8 <= end; ) {
      if (++boxes > MAX_ENTRIES) throw new ArtworkLimit();
      const header = await read(offset, 8);
      const kind = header.toString("ascii", 4, 8);
      let length = header.readUInt32BE();
      let head = 8;
      if (length === 1) {
        const n = (await read(offset + 8, 8)).readBigUInt64BE();
        if (n > BigInt(Number.MAX_SAFE_INTEGER)) throw new ArtworkLimit();
        length = Number(n);
        head = 16;
      }
      if (length === 0) length = end - offset;
      if (length < head || offset + length > end) throw new ArtworkLimit();
      if (inCover && kind === "data") {
        return picture(offset + head + 8, length - head - 8);
      }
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
    if ([".m4a", ".m4b"].includes(extension)) {
      return (
        (await mp4(0, size)) ?? {
          outcome: "skipped",
          reason: "embedded_artwork_absent",
        }
      );
    }
    if (extension === ".wav") {
      let offset = 12;
      let count = 0;
      while (offset + 8 <= size) {
        if (++count > MAX_ENTRIES) throw new ArtworkLimit();
        const h = await read(offset, 8);
        const n = h.readUInt32LE(4);
        if (offset + 8 + n > size) throw new ArtworkLimit();
        if (h.toString("ascii", 0, 4).toLowerCase() === "id3 ") {
          return await id3(offset + 8);
        }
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
    if (error instanceof ArtworkLimit || error instanceof RangeError) {
      return {
        outcome: "unavailable",
        reason: "embedded_artwork_metadata_limit",
      };
    }
    throw error;
  } finally {
    await handle.close();
  }
}

export async function readEmbeddedAudioArtworkBuffer(
  file: string,
  artwork: Extract<EmbeddedArtwork, { outcome: "completed" }>,
): Promise<Buffer> {
  const handle = await fs.open(file, "r");
  try {
    const data = Buffer.alloc(artwork.entry.size);
    const { bytesRead } = await handle.read(
      data,
      0,
      artwork.entry.size,
      artwork.entry.offset,
    );
    if (bytesRead !== artwork.entry.size || crc32(data) !== artwork.entry.crc) {
      throw new ArchiveSafetyError("Embedded artwork integrity failed");
    }
    return data;
  } finally {
    await handle.close();
  }
}

export async function inspectAudio(
  file: string,
  filename: string,
  module: "audiobooks" | "music" | "podcasts" = "audiobooks",
) {
  const extension = path.extname(filename).slice(1).toLowerCase();
  if (!eligibleFormat(filename, module)) {
    throw new ArchiveSafetyError("Unsupported audio format");
  }
  const handle = await fs.open(file, "r");
  try {
    const header = Buffer.alloc(16);
    const { bytesRead } = await handle.read(header, 0, header.length, 0);
    const id = header.toString("ascii");
    if (bytesRead < 12) throw new ArchiveSafetyError("Invalid audio signature");
    if (id.startsWith("ID3")) {
      if (header.subarray(6, 10).some((b) => b > 127)) {
        throw new ArchiveSafetyError("Invalid audio tag size");
      }
      const length =
        header[6]! * 2097152 +
        header[7]! * 16384 +
        header[8]! * 128 +
        header[9]!;
      if (length > MAX_METADATA || length + 10 > (await handle.stat()).size) {
        throw new ArchiveSafetyError("Audio metadata size limit");
      }
      if (extension === "aac") {
        const footer = header[3] === 4 && header[5]! & 0x10 ? 10 : 0;
        const frame = await handle.read(header, 0, 7, 10 + length + footer);
        if (frame.bytesRead !== 7) {
          throw new ArchiveSafetyError("Invalid audio signature");
        }
      }
    }
    const valid =
      extension === "wav"
        ? id.startsWith("RIFF") && id.slice(8, 12) === "WAVE"
        : extension === "flac"
          ? id.startsWith("fLaC")
          : extension === "aac"
            ? header[0] === 255 && (header[1]! & 0xf6) === 0xf0
            : ["opus", "ogg"].includes(extension)
              ? id.startsWith("OggS")
              : ["m4a", "m4b"].includes(extension)
                ? id.slice(4, 8) === "ftyp"
                : id.startsWith("ID3") ||
                  (header[0] === 255 && (header[1]! & 0xe0) === 0xe0);
    if (!valid) throw new ArchiveSafetyError("Invalid audio signature");
    return {
      format: "audio" as const,
      extension,
      module,
      workType:
        module === "music"
          ? ("album" as const)
          : module === "podcasts"
            ? ("podcast_episode" as const)
            : ("audiobook" as const),
      mediaType:
        extension === "wav"
          ? "audio/wav"
          : extension === "flac"
            ? "audio/flac"
            : extension === "aac"
              ? "audio/aac"
              : ["opus", "ogg"].includes(extension)
                ? "audio/ogg"
                : ["m4a", "m4b"].includes(extension)
                  ? "audio/mp4"
                  : "audio/mpeg",
    };
  } finally {
    await handle.close();
  }
}

export async function extractLocalAudio(
  file: string,
  filename: string,
  signal: AbortSignal,
  module: "audiobooks" | "music" | "podcasts" = "audiobooks",
) {
  signal.throwIfAborted();
  let parsed;
  try {
    parsed = await parseFile(file, {
      skipCovers: true,
      duration: false,
      includeChapters: true,
    });
  } catch {
    throw new ArchiveSafetyError("Invalid audio publication");
  }
  signal.throwIfAborted();
  if (!parsed.format.codec) throw new ArchiveSafetyError("Unknown audio codec");
  const extension = path.extname(filename).slice(1).toLowerCase();
  if (
    (extension === "aac" && !/^AAC$/i.test(parsed.format.codec)) ||
    (extension === "opus" && !/^opus$/i.test(parsed.format.codec)) ||
    (extension === "mp3" &&
      !/^MPEG (?:1|2|2\.5) Layer 3$/.test(parsed.format.codec)) ||
    (["m4a", "m4b"].includes(extension) && !parsed.format.sampleRate)
  ) {
    throw new ArchiveSafetyError("Audio codec does not match approved format");
  }
  const tags = audioTagsFromMetadata(parsed, filename);
  const artwork = await readEmbeddedAudioArtwork(file, filename, signal);
  if ((parsed.format.chapters?.length ?? 0) > MAX_ENTRIES) {
    throw new ArchiveSafetyError("Audio chapter limit");
  }
  const mp4 = ["m4a", "m4b"].includes(extension)
    ? await readMp4Chapters(file, signal).catch(() => null)
    : null;
  if (mp4) tags.durationSeconds = mp4.durationSeconds;
  const chapters = mp4
    ? mp4.chapters
    : (parsed.format.chapters ?? []).flatMap((c) => {
        const scale = c.timeScale ?? 1;
        const startSeconds = c.start / scale;
        const endSeconds = c.end === undefined ? undefined : c.end / scale;
        return scale > 0 &&
          Number.isFinite(startSeconds) &&
          startSeconds >= 0 &&
          (endSeconds === undefined ||
            (Number.isFinite(endSeconds) && endSeconds >= startSeconds))
          ? [
              {
                title: c.title,
                startSeconds,
                ...(endSeconds === undefined ? {} : { endSeconds }),
              },
            ]
          : [];
      });
  if (module === "podcasts") {
    const common = parsed.common;
    const date = common.date ?? (common.year ? String(common.year) : undefined);
    return {
      ...tags,
      title: tags.title ?? titleFromPath(filename),
      authors: tags.authors ?? [],
      subjects: tags.genres ?? [],
      artwork,
      chapters,
      showTitle: common.tvShow ?? common.album,
      episodeNumber: common.tvEpisode ?? common.track.no ?? undefined,
      seasonNumber: common.tvSeason ?? common.disk.no ?? undefined,
      publishedAt:
        date && Number.isFinite(Date.parse(date))
          ? new Date(date).toISOString()
          : undefined,
      codec: parsed.format.codec,
      provenance: "embedded.podcast.tags" as const,
      titleProvenance: tags.title ? "embedded" : "filename",
    };
  }
  if (module === "music") {
    const music = musicTagsFromMetadata(parsed);
    const artists =
      music.artists ?? (music.albumArtist ? [music.albumArtist] : []);
    return {
      ...music,
      artwork,
      chapters,
      title: music.title ?? titleFromPath(filename),
      authors: artists,
      artists,
      subjects: music.genres ?? [],
      codec: parsed.format.codec,
      provenance: "embedded.music.tags" as const,
      titleProvenance: music.title ? "embedded.music.tags" : "filename",
      identifiers: music.musicbrainzReleaseId
        ? [{ scheme: "musicbrainz_release", value: music.musicbrainzReleaseId }]
        : [],
    };
  }
  return {
    ...tags,
    album: parsed.common.album,
    albumArtist: parsed.common.albumartist,
    artwork,
    chapters,
    title: tags.title ?? titleFromPath(filename),
    authors: tags.authors ?? [],
    narrators: tags.narrators ?? [],
    subjects: tags.genres ?? [],
    codec: parsed.format.codec,
    sampleRate: parsed.format.sampleRate,
    provenance: "embedded.audio.tags" as const,
    titleProvenance: tags.title ? "embedded.audio.tags" : "filename",
    identifiers: tags.asin ? [{ scheme: "asin", value: tags.asin }] : [],
  };
}
