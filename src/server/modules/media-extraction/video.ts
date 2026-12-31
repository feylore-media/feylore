import fs from "node:fs/promises";
import path from "node:path";
import { parseBuffer } from "music-metadata";
import { ArchiveSafetyError, IdentityReviewError } from "./errors.js";
import { eligibleFormat } from "../../../shared/media-formats.js";

const MAX_METADATA = 16 * 1024 * 1024;

export function parseMovieFilename(filename: string): {
  title: string;
  year?: string;
} {
  const base = path.basename(filename, path.extname(filename));
  const parenMatch = /^(.*)\s+\((\d{4})\)\s*$/.exec(base);
  if (parenMatch) {
    return { title: parenMatch[1]!.trim(), year: parenMatch[2] };
  }
  const dashMatch = /^(.*)\s+-\s+(\d{4})\s*$/.exec(base);
  if (dashMatch) {
    return { title: dashMatch[1]!.trim(), year: dashMatch[2] };
  }
  return { title: base.trim() };
}

/** Seek over media payloads; bound all metadata reads, entries and recursion. No codecs are executed. */
export async function inspectVideo(
  file: string,
  filename: string,
  module: "movies" | "tv",
  signal: AbortSignal,
) {
  const candidate = eligibleFormat(filename, module);
  if (!candidate) throw new ArchiveSafetyError("Unsupported video format");
  const handle = await fs.open(file, "r");
  const size = (await handle.stat()).size;
  let budget = MAX_METADATA;
  let entries = 0;
  const read = async (position: number, length: number) => {
    signal.throwIfAborted();
    if (
      !Number.isSafeInteger(position) ||
      !Number.isSafeInteger(length) ||
      position < 0 ||
      length < 0 ||
      position + length > size ||
      length > budget ||
      ++entries > 10000
    ) {
      throw new ArchiveSafetyError("Video inspection limit or invalid offsets");
    }
    budget -= length;
    const data = Buffer.alloc(length);
    if ((await handle.read(data, 0, length, position)).bytesRead !== length) {
      throw new ArchiveSafetyError("Truncated video");
    }
    return data;
  };
  let durationSeconds: number | undefined;
  let width = 0;
  let height = 0;
  let codec = "";
  let hasPayload = false;
  let hasVideo = false;
  let embeddedTitle: string | undefined;
  try {
    const head = await read(0, Math.min(16, size));
    if (["mp4", "mov", "m4v"].includes(candidate.id)) {
      if (head.toString("ascii", 4, 8) !== "ftyp") {
        throw new ArchiveSafetyError("Invalid ISO video signature");
      }
      const walk = async (
        start: number,
        end: number,
        depth: number,
      ): Promise<void> => {
        if (depth > 10) {
          throw new ArchiveSafetyError("Video metadata nesting limit");
        }
        let at = start;
        while (at < end) {
          if (end - at < 8) throw new ArchiveSafetyError("Invalid video atom");
          const h = await read(at, 8);
          const type = h.toString("latin1", 4);
          const n = h.readUInt32BE(0);
          let length = n;
          let header = 8;
          if (n === 1) {
            length = Number((await read(at + 8, 8)).readBigUInt64BE());
            header = 16;
          }
          if (n === 0) length = end - at;
          if (
            !Number.isSafeInteger(length) ||
            length < header ||
            at + length > end
          ) {
            throw new ArchiveSafetyError("Invalid video atom length");
          }
          const body = at + header;
          const bytes = length - header;
          if (type === "mdat") hasPayload ||= bytes > 0;
          else if (["moov", "trak", "mdia", "minf", "stbl"].includes(type)) {
            await walk(body, at + length, depth + 1);
          } else if (type === "mvhd") {
            const b = await read(body, Math.min(bytes, 40));
            if (
              b.length < 20 ||
              ![0, 1].includes(b[0]!) ||
              (b[0] === 1 && b.length < 32)
            ) {
              throw new ArchiveSafetyError("Invalid video duration");
            }
            const scale = b.readUInt32BE(b[0] === 1 ? 20 : 12);
            if (!scale) {
              throw new ArchiveSafetyError("Invalid video time scale");
            }
            durationSeconds =
              (b[0] === 1
                ? Number(b.readBigUInt64BE(24))
                : b.readUInt32BE(16)) / scale;
          } else if (type === "hdlr" && bytes >= 12) {
            hasVideo ||=
              (await read(body, 12)).toString("ascii", 8, 12) === "vide";
          } else if (type === "tkhd" && bytes >= 84) {
            const b = await read(at + length - 8, 8);
            width = Math.max(width, b.readUInt32BE(0) / 65536);
            height = Math.max(height, b.readUInt32BE(4) / 65536);
          } else if (type === "stsd" && bytes >= 16) {
            const b = await read(body, 16);
            const count = b.readUInt32BE(4);
            if (count > 128) {
              throw new ArchiveSafetyError("Video sample description limit");
            }
            if (count && width && height) codec ||= b.toString("ascii", 12, 16);
          }
          at += length;
        }
      };
      await walk(0, size, 0);
    } else if (candidate.id === "avi") {
      if (
        head.toString("ascii", 0, 4) !== "RIFF" ||
        head.toString("ascii", 8, 12) !== "AVI "
      ) {
        throw new ArchiveSafetyError("Invalid AVI signature");
      }
      const walk = async (
        start: number,
        end: number,
        depth: number,
      ): Promise<void> => {
        if (depth > 8) throw new ArchiveSafetyError("AVI nesting limit");
        let at = start;
        while (at + 8 <= end) {
          const h = await read(at, 8);
          const type = h.toString("ascii", 0, 4);
          const length = h.readUInt32LE(4);
          const next = at + 8 + length;
          if (next > end) throw new ArchiveSafetyError("Truncated AVI chunk");
          if (type === "LIST") {
            if (length < 4) throw new ArchiveSafetyError("Invalid AVI list");
            const kind = (await read(at + 8, 4)).toString("ascii");
            if (kind === "movi") hasPayload ||= length > 4;
            else await walk(at + 12, next, depth + 1);
          } else if (type === "avih" && length >= 40) {
            const b = await read(at + 8, 40);
            durationSeconds =
              (b.readUInt32LE(0) * b.readUInt32LE(16)) / 1000000;
            width = b.readUInt32LE(32);
            height = b.readUInt32LE(36);
          } else if (type === "strh" && length >= 8) {
            const b = await read(at + 8, 8);
            if (b.toString("ascii", 0, 4) === "vids") {
              hasVideo = true;
              codec = b.toString("ascii", 4, 8).replaceAll("\0", "") || "DIB";
            }
          }
          at = next + (length % 2);
        }
      };
      const end = head.readUInt32LE(4) + 8;
      if (end > size) throw new ArchiveSafetyError("Truncated AVI container");
      await walk(12, end, 0);
    } else {
      if (head.readUInt32BE(0) !== 0x1a45dfa3) {
        throw new ArchiveSafetyError("Invalid EBML signature");
      }
      const element = async (at: number) => {
        const b = await read(at, Math.min(12, size - at));
        const widthOf = (v: number) => {
          for (let n = 1; n <= 8; n++) if (v & (1 << (8 - n))) return n;
          throw new ArchiveSafetyError("Invalid EBML integer");
        };
        const idWidth = widthOf(b[0]!);
        if (idWidth > 4 || b.length <= idWidth) {
          throw new ArchiveSafetyError("Invalid EBML ID");
        }
        const lenWidth = widthOf(b[idWidth]!);
        if (idWidth + lenWidth > b.length) {
          throw new ArchiveSafetyError("Invalid EBML size");
        }
        let length = BigInt(b[idWidth]! & ((1 << (8 - lenWidth)) - 1));
        for (let i = 1; i < lenWidth; i++) {
          length = (length << 8n) | BigInt(b[idWidth + i]!);
        }
        const unknown = length === (1n << BigInt(7 * lenWidth)) - 1n;
        const body = at + idWidth + lenWidth;
        return {
          id: b.readUIntBE(0, idWidth),
          body,
          length: unknown ? size - body : Number(length),
          unknown,
        };
      };
      const ebml = await element(0);
      const segment = await element(ebml.body + ebml.length);
      if (segment.id !== 0x18538067 || segment.body + segment.length > size) {
        throw new ArchiveSafetyError("Invalid Matroska segment");
      }
      const header = await read(0, ebml.body + ebml.length);
      const chunks: Buffer[] = [];
      const validateMetadata = async (
        start: number,
        end: number,
        depth = 0,
      ): Promise<void> => {
        if (depth > 8) {
          throw new ArchiveSafetyError("Matroska metadata nesting limit");
        }
        for (let at = start; at < end;) {
          const e = await element(at);
          if (e.unknown || e.body + e.length > end || e.length < 0) {
            throw new ArchiveSafetyError("Invalid Matroska metadata bounds");
          }
          if ([0xae, 0xe0, 0xe1, 0x55b0, 0x55d0].includes(e.id)) {
            await validateMetadata(e.body, e.body + e.length, depth + 1);
          }
          at = e.body + e.length;
        }
      };
      for (let at = segment.body; at < segment.body + segment.length;) {
        const e = await element(at);
        if (
          !Number.isSafeInteger(e.length) ||
          e.body + e.length > segment.body + segment.length ||
          e.length < 0
        ) {
          throw new ArchiveSafetyError("Invalid Matroska element");
        }
        if (e.id === 0x1f43b675) hasPayload ||= e.length > 0;
        else if ([0x1549a966, 0x1654ae6b].includes(e.id)) {
          await validateMetadata(e.body, e.body + e.length);
          chunks.push(await read(at, e.body + e.length - at));
        }
        if (e.unknown && e.id !== 0x1f43b675) {
          throw new ArchiveSafetyError("Unbounded Matroska metadata");
        }
        at = e.body + e.length;
      }
      const segmentHeader = Buffer.alloc(8);
      segmentHeader.writeUInt32BE(0x18538067);
      const length = chunks.reduce((sum, chunk) => sum + chunk.length, 0);
      segmentHeader.writeUInt32BE(0x10000000 + length, 4);
      const metadata = await parseBuffer(
        Buffer.concat([header, segmentHeader, ...chunks]),
        { mimeType: "video/x-matroska" },
        { skipCovers: true },
      );
      if (
        candidate.id === "webm" &&
        metadata.format.container !== "EBML/webm"
      ) {
        throw new ArchiveSafetyError("WebM document type mismatch");
      }
      const track = metadata.format.trackInfo.find((t) => t.video);
      hasVideo = !!track;
      width = track?.video?.pixelWidth ?? 0;
      height = track?.video?.pixelHeight ?? 0;
      codec = track?.codecName ?? "";
      durationSeconds = metadata.format.duration;
      embeddedTitle = metadata.common.title;
    }
    if (
      !hasVideo ||
      !hasPayload ||
      !width ||
      !height ||
      width > 65536 ||
      height > 65536 ||
      !codec ||
      (durationSeconds !== undefined &&
        (!Number.isFinite(durationSeconds) || durationSeconds <= 0))
    ) {
      throw new ArchiveSafetyError("Missing or invalid video stream metadata");
    }
    return {
      format: "video" as const,
      extension: candidate.id,
      module,
      workType:
        module === "movies" ? ("movie" as const) : ("tv_episode" as const),
      mediaType:
        candidate.id === "avi"
          ? "video/x-msvideo"
          : candidate.id === "mkv"
            ? "video/x-matroska"
            : candidate.id === "webm"
              ? "video/webm"
              : candidate.id === "mov"
                ? "video/quicktime"
                : "video/mp4",
      width,
      height,
      codec,
      durationSeconds,
      embeddedTitle,
    };
  } finally {
    await handle.close();
  }
}

export async function extractLocalVideo(
  file: string,
  filename: string,
  module: "movies" | "tv",
  signal: AbortSignal,
) {
  const technical = await inspectVideo(file, filename, module, signal);
  const movie = parseMovieFilename(filename);
  const base = path.basename(filename, path.extname(filename));
  const tv =
    /^(.*?)\bS(\d{1,3})E(\d{1,5})((?:E\d{1,5})*)(?:\b|[ ._-])(?:[ ._-]*(.*))?$/i.exec(
      base,
    );
  if (module === "tv" && !tv) {
    return {
      ...technical,
      title: technical.embeddedTitle ?? base,
      authors: [] as string[],
      subjects: [] as string[],
      provenance: "video.container" as const,
      identityUnavailable: true,
    };
  }
  const episodes = tv
    ? [
        Number(tv[3]),
        ...[...tv[4]!.matchAll(/E(\d+)/gi)].map((m) => Number(m[1])),
      ]
    : undefined;
  if (
    episodes &&
    (episodes.length > 32 || new Set(episodes).size !== episodes.length)
  ) {
    throw new IdentityReviewError("Invalid multi-episode numbering");
  }
  return {
    ...technical,
    title:
      technical.embeddedTitle ??
      (module === "tv" ? tv![5] || `Episode ${tv![3]}` : movie.title),
    releaseDate: module === "movies" ? movie.year : undefined,
    showTitle: tv?.[1]?.replace(/[._-]+/g, " ").trim(),
    seasonNumber: tv ? Number(tv[2]) : undefined,
    episodeNumbers: episodes,
    authors: [] as string[],
    subjects: [] as string[],
    provenance: "video.container" as const,
    titleProvenance: technical.embeddedTitle ? "embedded" : "filename",
  };
}
