import { parseStream, type IAudioMetadata } from "music-metadata";
import type { FileService } from "../../files/service.js";

export const EXTRACTOR_MUSIC_TAGS = "embedded.music.tags";

/** Hard cap on embedded cover art extracted from audio tags (4 MiB). */
export const MAX_EMBEDDED_ARTWORK_BYTES = 4 * 1024 * 1024;
/** Hard cap on embedded lyric payload length (256 KiB). */
export const MAX_EMBEDDED_LYRICS_CHARS = 256 * 1024;

export interface MusicTagBibliographic {
  title?: string;
  album?: string;
  albumArtist?: string;
  artists?: string[];
  genres?: string[];
  discNumber?: number;
  totalDiscs?: number;
  discSubtitle?: string;
  trackNumber?: number;
  durationSeconds?: number;
  releaseDate?: string;
  releaseType?: string;
  secondaryTypes?: string[];
  isCompilation?: boolean;
  recordLabel?: string;
  catalogNumber?: string;
  barcode?: string;
  isrc?: string;
  musicbrainzRecordingId?: string;
  musicbrainzReleaseId?: string;
  musicbrainzReleaseGroupId?: string;
  musicbrainzArtistId?: string;
  musicbrainzAlbumArtistId?: string;
  replaygainTrackGainDb?: number;
  replaygainTrackPeak?: number;
  replaygainAlbumGainDb?: number;
  replaygainAlbumPeak?: number;
  lyrics?: string;
  lyricsSynced?: boolean;
  codec?: string;
  lossless?: boolean;
  sampleRate?: number;
  bitDepth?: number;
  bitrateKbps?: number;
  channels?: number;
  embeddedCover?: { buffer: Buffer; mediaType: string };
}

function firstString(value: unknown): string | undefined {
  if (typeof value === "string" && value.trim()) return value.trim();
  if (Array.isArray(value)) {
    const first = value.find((v) => typeof v === "string" && v.trim());
    if (typeof first === "string") return first.trim();
  }
  return undefined;
}

function parseGainDb(
  ratio: { dB?: number } | string | number | undefined,
): number | undefined {
  if (typeof ratio === "number" && Number.isFinite(ratio)) return ratio;
  if (ratio && typeof ratio === "object" && typeof ratio.dB === "number") {
    return Number.isFinite(ratio.dB) ? ratio.dB : undefined;
  }
  if (typeof ratio === "string") {
    const match = ratio.match(/(-?\d+(?:\.\d+)?)/);
    if (match) {
      const parsed = Number(match[1]);
      if (Number.isFinite(parsed)) return parsed;
    }
  }
  return undefined;
}

function parsePeak(
  peak: { ratio?: number } | string | number | undefined,
): number | undefined {
  if (typeof peak === "number" && Number.isFinite(peak) && peak > 0) {
    return peak;
  }
  if (peak && typeof peak === "object" && typeof peak.ratio === "number") {
    return Number.isFinite(peak.ratio) && peak.ratio > 0
      ? peak.ratio
      : undefined;
  }
  if (typeof peak === "string") {
    const parsed = Number(peak.trim());
    if (Number.isFinite(parsed) && parsed > 0) return parsed;
  }
  return undefined;
}

const PRIMARY_TYPES = new Set(["album", "ep", "single", "broadcast", "other"]);
const SECONDARY_TYPES = new Set([
  "compilation",
  "soundtrack",
  "spokenword",
  "interview",
  "live",
  "remix",
  "dj_mix",
  "mixtape",
  "demo",
  "field_recording",
]);

function normalizeReleaseTypes(raw: string[] | undefined): {
  releaseType?: string;
  secondaryTypes?: string[];
} {
  if (!raw || raw.length === 0) return {};
  let primary: string | undefined;
  const secondary: string[] = [];
  for (const entry of raw) {
    for (const part of entry.split(/[;,/]+/)) {
      const norm = part
        .trim()
        .toLowerCase()
        .replace(/[\s-]+/g, "_");
      if (!norm) continue;
      if (!primary && PRIMARY_TYPES.has(norm)) {
        primary = norm;
      } else if (SECONDARY_TYPES.has(norm) && !secondary.includes(norm)) {
        secondary.push(norm);
      }
    }
  }
  return {
    releaseType: primary,
    secondaryTypes: secondary.length > 0 ? secondary : undefined,
  };
}

function extractLyricsText(rawLyrics: IAudioMetadata["common"]["lyrics"]): {
  lyrics?: string;
  lyricsSynced?: boolean;
} {
  if (!rawLyrics || rawLyrics.length === 0) return {};
  for (const item of rawLyrics as Array<
    | string
    | { text?: string; syncText?: Array<{ text?: string; timestamp?: number }> }
  >) {
    if (typeof item === "string" && item.trim()) {
      const text = item.trim().slice(0, MAX_EMBEDDED_LYRICS_CHARS);
      const synced = /\[\d{1,2}:\d{2}(?:\.\d{1,3})?\]/.test(text);
      return { lyrics: text, lyricsSynced: synced };
    }
    if (item && typeof item === "object") {
      if (Array.isArray(item.syncText) && item.syncText.length > 0) {
        const lines = item.syncText
          .filter((line) => typeof line.text === "string")
          .map((line) => {
            const ms = line.timestamp ?? 0;
            const totalSec = Math.max(0, ms / 1000);
            const mins = Math.floor(totalSec / 60);
            const secs = (totalSec % 60).toFixed(2).padStart(5, "0");
            return `[${String(mins).padStart(2, "0")}:${secs}]${line.text}`;
          });
        const joined = lines.join("\n").slice(0, MAX_EMBEDDED_LYRICS_CHARS);
        if (joined) return { lyrics: joined, lyricsSynced: true };
      }
      if (typeof item.text === "string" && item.text.trim()) {
        const text = item.text.trim().slice(0, MAX_EMBEDDED_LYRICS_CHARS);
        const synced = /\[\d{1,2}:\d{2}(?:\.\d{1,3})?\]/.test(text);
        return { lyrics: text, lyricsSynced: synced };
      }
    }
  }
  return {};
}

/**
 * Bounded-memory streaming audio tag extraction using music-metadata's `parseStream`.
 * Never buffers entire lossless audio files into RAM.
 */
export async function extractMusicTagsFromFile(
  files: FileService,
  fileId: string,
): Promise<MusicTagBibliographic> {
  const file = await files.getFile(fileId);
  const { stream } = await files.getStream(fileId);
  try {
    const metadata = await parseStream(
      stream,
      {
        mimeType: file.mediaType ?? undefined,
        size: file.size > 0 ? file.size : undefined,
      },
      {
        duration: true,
        skipCovers: false,
      },
    );
    return musicTagsFromMetadata(metadata);
  } finally {
    stream.destroy();
  }
}

export function musicTagsFromMetadata(
  metadata: IAudioMetadata,
): MusicTagBibliographic {
  const common = metadata.common;
  const format = metadata.format;

  const artists: string[] = [];
  if (common.artist) artists.push(common.artist);
  for (const artist of common.artists ?? []) {
    if (!artists.includes(artist)) artists.push(artist);
  }

  const albumArtist =
    common.albumartist ??
    (common.artists?.length === 1 ? common.artists[0] : undefined);

  const genres = [...(common.genre ?? [])];

  const musicbrainzRecordingId = firstString(
    common.musicbrainz_recordingid ?? common.musicbrainz_trackid,
  );
  const musicbrainzReleaseId = firstString(common.musicbrainz_albumid);
  const musicbrainzReleaseGroupId = firstString(
    common.musicbrainz_releasegroupid,
  );
  const musicbrainzArtistId = firstString(common.musicbrainz_artistid);
  const musicbrainzAlbumArtistId = firstString(
    common.musicbrainz_albumartistid,
  );

  let releaseDate: string | undefined;
  const year = common.year;
  if (typeof year === "number" && year > 0) {
    releaseDate = String(year);
  }
  const date = common.date;
  if (typeof date === "string" && date.trim()) {
    releaseDate = date.trim();
  }

  const { releaseType, secondaryTypes } = normalizeReleaseTypes(
    common.releasetype,
  );
  const { lyrics, lyricsSynced } = extractLyricsText(common.lyrics);

  let embeddedCover: { buffer: Buffer; mediaType: string } | undefined;
  const pic = common.picture?.[0];
  if (
    pic &&
    pic.data &&
    pic.data.byteLength > 0 &&
    pic.data.byteLength <= MAX_EMBEDDED_ARTWORK_BYTES &&
    typeof pic.format === "string" &&
    pic.format.startsWith("image/")
  ) {
    embeddedCover = {
      buffer: Buffer.from(pic.data),
      mediaType: pic.format,
    };
  }

  return {
    title: common.title,
    album: common.album,
    albumArtist,
    artists: artists.length > 0 ? artists : undefined,
    genres: genres.length > 0 ? genres : undefined,
    discNumber: common.disk?.no ?? undefined,
    totalDiscs: common.disk?.of ?? undefined,
    discSubtitle: firstString(common.discsubtitle),
    trackNumber: common.track?.no ?? undefined,
    durationSeconds:
      format.duration && format.duration > 0
        ? Math.round(format.duration)
        : undefined,
    releaseDate,
    releaseType,
    secondaryTypes,
    isCompilation:
      common.compilation === true ||
      secondaryTypes?.includes("compilation") === true
        ? true
        : undefined,
    recordLabel: firstString(common.label),
    catalogNumber: firstString(common.catalognumber),
    barcode: firstString(common.barcode),
    isrc: firstString(common.isrc),
    musicbrainzRecordingId,
    musicbrainzReleaseId,
    musicbrainzReleaseGroupId,
    musicbrainzArtistId,
    musicbrainzAlbumArtistId,
    replaygainTrackGainDb: parseGainDb(common.replaygain_track_gain),
    replaygainTrackPeak: parsePeak(common.replaygain_track_peak),
    replaygainAlbumGainDb: parseGainDb(common.replaygain_album_gain),
    replaygainAlbumPeak: parsePeak(common.replaygain_album_peak),
    lyrics,
    lyricsSynced,
    codec: format.codec ?? format.container ?? undefined,
    lossless:
      typeof format.lossless === "boolean" ? format.lossless : undefined,
    sampleRate:
      typeof format.sampleRate === "number" && format.sampleRate > 0
        ? Math.round(format.sampleRate)
        : undefined,
    bitDepth:
      typeof format.bitsPerSample === "number" && format.bitsPerSample > 0
        ? Math.round(format.bitsPerSample)
        : undefined,
    bitrateKbps:
      typeof format.bitrate === "number" && format.bitrate > 0
        ? Math.round(format.bitrate / 1000)
        : undefined,
    channels:
      typeof format.numberOfChannels === "number" && format.numberOfChannels > 0
        ? Math.round(format.numberOfChannels)
        : undefined,
    embeddedCover,
  };
}

export function musicTagsToPayload(
  data: MusicTagBibliographic,
): Record<string, unknown> {
  const artists =
    data.artists ?? (data.albumArtist ? [data.albumArtist] : undefined);

  return {
    title: data.album ?? data.title,
    trackTitle: data.title,
    album: data.album,
    authors: artists,
    artists,
    genres: data.genres,
    releaseDate: data.releaseDate,
    releaseType: data.releaseType,
    secondaryTypes: data.secondaryTypes,
    recordLabel: data.recordLabel,
    catalogNumber: data.catalogNumber,
    barcode: data.barcode,
    isrc: data.isrc,
    runtime: data.durationSeconds,
    musicbrainzRecordingId: data.musicbrainzRecordingId,
    musicbrainzReleaseId: data.musicbrainzReleaseId,
    musicbrainzReleaseGroupId: data.musicbrainzReleaseGroupId,
    musicbrainzArtistId: data.musicbrainzArtistId,
    musicbrainzAlbumArtistId: data.musicbrainzAlbumArtistId,
  };
}
