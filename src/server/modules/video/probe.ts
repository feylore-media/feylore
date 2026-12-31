import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import type {
  AudioStreamInfo,
  SubtitleStreamInfo,
  VideoChapterInfo,
  VideoStreamInfo,
  VideoTechnicalProfile,
} from "../../../shared/video.js";
import { extractLocalVideo } from "../media-extraction/video.js";

const execFileAsync = promisify(execFile);

const TEXT_SUBTITLE_CODECS = new Set([
  "subrip",
  "srt",
  "webvtt",
  "vtt",
  "ass",
  "ssa",
  "mov_text",
  "text",
  "utf8",
  "ttml",
]);

export interface FfmpegToolsInfo {
  ffmpegPath: string | null;
  ffprobePath: string | null;
  ffmpegAvailable: boolean;
  ffprobeAvailable: boolean;
}

let cachedTools: FfmpegToolsInfo | null = null;

async function probeBinary(candidate: string): Promise<string | null> {
  try {
    await execFileAsync(candidate, ["-version"], {
      timeout: 5000,
      windowsHide: true,
    });
    return candidate;
  } catch {
    return null;
  }
}

/** Cached detection of ffmpeg and ffprobe binaries (honors FFMPEG_PATH / FFPROBE_PATH). */
export async function detectFfmpegTools(
  force = false,
): Promise<FfmpegToolsInfo> {
  if (cachedTools && !force) return cachedTools;
  const ffmpegCandidate = process.env.FFMPEG_PATH || "ffmpeg";
  const ffprobeCandidate = process.env.FFPROBE_PATH || "ffprobe";
  const [ffmpegPath, ffprobePath] = await Promise.all([
    probeBinary(ffmpegCandidate),
    probeBinary(ffprobeCandidate),
  ]);
  cachedTools = {
    ffmpegPath,
    ffprobePath,
    ffmpegAvailable: Boolean(ffmpegPath),
    ffprobeAvailable: Boolean(ffprobePath),
  };
  return cachedTools;
}

export function resetFfmpegToolsCacheForTest(): void {
  cachedTools = null;
}

function parseRationalFps(raw: unknown): number | null {
  if (typeof raw !== "string" || !raw.includes("/")) return null;
  const [numStr, denStr] = raw.split("/");
  const num = Number(numStr);
  const den = Number(denStr);
  if (!Number.isFinite(num) || !Number.isFinite(den) || den <= 0 || num <= 0) {
    return null;
  }
  return Number((num / den).toFixed(3));
}

function detectHdrFormat(
  stream: Record<string, unknown>,
): "none" | "hdr10" | "hlg" | "dovi" {
  const sideData = Array.isArray(stream.side_data_list)
    ? stream.side_data_list
    : [];
  for (const item of sideData) {
    if (
      item &&
      typeof item === "object" &&
      String((item as Record<string, unknown>).side_data_type ?? "")
        .toLowerCase()
        .includes("dovi")
    ) {
      return "dovi";
    }
  }
  const transfer = String(stream.color_transfer ?? "").toLowerCase();
  if (transfer === "smpte2084") return "hdr10";
  if (transfer === "arib-std-b67") return "hlg";
  return "none";
}

function normalizeContainer(
  formatName: string | undefined,
  fullPath: string,
): string {
  const ext = path.extname(fullPath).slice(1).toLowerCase();
  if (ext) {
    if (ext === "m4v") return "mp4";
    return ext;
  }
  const first = (formatName ?? "").split(",")[0]?.trim().toLowerCase();
  if (first === "matroska") return "mkv";
  if (first === "mov") return "mp4";
  return first || "unknown";
}

interface RawFfprobeOutput {
  format?: {
    format_name?: string;
    duration?: string;
    size?: string;
    bit_rate?: string;
  };
  streams?: Array<Record<string, unknown>>;
  chapters?: Array<{
    id?: number;
    start_time?: string;
    end_time?: string;
    tags?: { title?: string };
  }>;
}

/**
 * Inspect a video file without loading whole-file bytes into memory.
 * Uses `ffprobe` when available; otherwise falls back to bounded header-only parsing.
 */
export async function probeVideoFile(
  fullPath: string,
  options: { signal?: AbortSignal; timeoutMs?: number } = {},
): Promise<VideoTechnicalProfile> {
  const stat = await fs.stat(fullPath);
  const tools = await detectFfmpegTools();

  if (tools.ffprobePath) {
    try {
      const { stdout } = await execFileAsync(
        tools.ffprobePath,
        [
          "-v",
          "quiet",
          "-print_format",
          "json",
          "-show_format",
          "-show_streams",
          "-show_chapters",
          fullPath,
        ],
        {
          timeout: options.timeoutMs ?? 15_000,
          maxBuffer: 4 * 1024 * 1024,
          signal: options.signal,
          windowsHide: true,
        },
      );
      const parsed = JSON.parse(stdout) as RawFfprobeOutput;
      return normalizeFfprobeOutput(parsed, fullPath, stat.size);
    } catch {
      // Fall back to header-only extraction if ffprobe fails on a minimal fixture
    }
  }

  // Bounded header-only fallback (reads only tiny container headers, never full file)
  const fallback = await extractLocalVideo(
    fullPath,
    path.basename(fullPath),
    "movies",
    options.signal ?? new AbortController().signal,
  ).catch(() => null);
  const ext = normalizeContainer(undefined, fullPath);
  return {
    container: ext,
    durationSeconds:
      fallback && "durationSeconds" in fallback && fallback.durationSeconds
        ? fallback.durationSeconds
        : null,
    sizeBytes: stat.size,
    bitrateBps: null,
    videoStreams: [],
    audioStreams: [],
    subtitleStreams: [],
    chapters: [],
    hasHdr: false,
    hdrFormat: "none",
    probedBy: "header",
    probedAt: new Date().toISOString(),
  };
}

export function normalizeFfprobeOutput(
  parsed: RawFfprobeOutput,
  fullPath: string,
  sizeBytes: number,
): VideoTechnicalProfile {
  const videoStreams: VideoStreamInfo[] = [];
  const audioStreams: AudioStreamInfo[] = [];
  const subtitleStreams: SubtitleStreamInfo[] = [];

  for (const s of parsed.streams ?? []) {
    const codecType = String(s.codec_type ?? "");
    const index = Number(s.index ?? 0);
    const codec = String(s.codec_name ?? "unknown").toLowerCase();
    const tags = (s.tags && typeof s.tags === "object" ? s.tags : {}) as Record<
      string,
      unknown
    >;
    const disposition = (
      s.disposition && typeof s.disposition === "object" ? s.disposition : {}
    ) as Record<string, unknown>;
    const isDefault = Number(disposition.default ?? 0) === 1;
    const isForced = Number(disposition.forced ?? 0) === 1;

    if (codecType === "video") {
      // Skip attached cover art / mjpeg stills
      if (Number(disposition.attached_pic ?? 0) === 1) continue;
      const hdrFormat = detectHdrFormat(s);
      const pixelFormat = typeof s.pix_fmt === "string" ? s.pix_fmt : null;
      const bitDepthRaw = Number(s.bits_per_raw_sample ?? 0);
      const inferredBitDepth =
        bitDepthRaw > 0
          ? bitDepthRaw
          : pixelFormat && /(?:12le|12be|p012)/i.test(pixelFormat)
            ? 12
            : pixelFormat && /(?:10le|10be|p010)/i.test(pixelFormat)
              ? 10
              : pixelFormat && /yuv420p$/i.test(pixelFormat)
                ? 8
                : null;
      videoStreams.push({
        index,
        codec,
        profile: typeof s.profile === "string" ? s.profile : null,
        width: Number(s.width) > 0 ? Number(s.width) : null,
        height: Number(s.height) > 0 ? Number(s.height) : null,
        fps:
          parseRationalFps(s.avg_frame_rate) ??
          parseRationalFps(s.r_frame_rate),
        pixelFormat,
        bitDepth: inferredBitDepth,
        colorTransfer:
          typeof s.color_transfer === "string" ? s.color_transfer : null,
        colorPrimaries:
          typeof s.color_primaries === "string" ? s.color_primaries : null,
        hdrFormat,
        bitrateBps:
          Number(s.bit_rate) > 0 ? Math.round(Number(s.bit_rate)) : null,
        isDefault,
      });
    } else if (codecType === "audio") {
      audioStreams.push({
        index,
        codec,
        channels: Number(s.channels) > 0 ? Number(s.channels) : null,
        channelLayout:
          typeof s.channel_layout === "string" ? s.channel_layout : null,
        sampleRateHz:
          Number(s.sample_rate) > 0 ? Math.round(Number(s.sample_rate)) : null,
        language:
          typeof tags.language === "string" && tags.language !== "und"
            ? tags.language
            : null,
        title: typeof tags.title === "string" ? tags.title : null,
        bitrateBps:
          Number(s.bit_rate) > 0 ? Math.round(Number(s.bit_rate)) : null,
        isDefault,
      });
    } else if (codecType === "subtitle") {
      subtitleStreams.push({
        index,
        codec,
        language:
          typeof tags.language === "string" && tags.language !== "und"
            ? tags.language
            : null,
        title: typeof tags.title === "string" ? tags.title : null,
        isDefault,
        isForced,
        isTextBased: TEXT_SUBTITLE_CODECS.has(codec),
      });
    }
  }

  const chapters: VideoChapterInfo[] = (parsed.chapters ?? [])
    .map((ch, idx) => ({
      id: typeof ch.id === "number" ? ch.id : idx,
      startSeconds: Number(ch.start_time ?? 0),
      endSeconds: Number(ch.end_time ?? 0),
      title: ch.tags?.title?.trim() || `Chapter ${idx + 1}`,
    }))
    .filter(
      (ch) =>
        Number.isFinite(ch.startSeconds) && ch.endSeconds >= ch.startSeconds,
    );

  const primaryHdr =
    videoStreams.find((v) => v.hdrFormat !== "none")?.hdrFormat ?? "none";
  const durationNum = Number(parsed.format?.duration ?? NaN);
  const bitrateNum = Number(parsed.format?.bit_rate ?? NaN);

  return {
    container: normalizeContainer(parsed.format?.format_name, fullPath),
    durationSeconds:
      Number.isFinite(durationNum) && durationNum > 0
        ? Math.round(durationNum)
        : null,
    sizeBytes: Number(parsed.format?.size) || sizeBytes,
    bitrateBps:
      Number.isFinite(bitrateNum) && bitrateNum > 0
        ? Math.round(bitrateNum)
        : null,
    videoStreams,
    audioStreams,
    subtitleStreams,
    chapters,
    hasHdr: primaryHdr !== "none",
    hdrFormat: primaryHdr,
    probedBy: "ffprobe",
    probedAt: new Date().toISOString(),
  };
}
