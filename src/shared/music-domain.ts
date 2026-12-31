import { z } from "zod";

export const MUSIC_RELEASE_PRIMARY_TYPES = [
  "album",
  "ep",
  "single",
  "broadcast",
  "other",
] as const;

export type MusicReleasePrimaryType =
  (typeof MUSIC_RELEASE_PRIMARY_TYPES)[number];

export const MUSIC_RELEASE_SECONDARY_TYPES = [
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
] as const;

export type MusicReleaseSecondaryType =
  (typeof MUSIC_RELEASE_SECONDARY_TYPES)[number];

export const MUSIC_PHYSICAL_FORMATS = [
  "vinyl_12",
  "vinyl_10",
  "vinyl_7",
  "cd",
  "sacd",
  "cassette",
  "minidisc",
  "box_set",
  "other",
] as const;

export type MusicPhysicalFormat = (typeof MUSIC_PHYSICAL_FORMATS)[number];

export const MUSIC_ARTIST_ROLES = [
  "primary",
  "featured",
  "remixer",
  "composer",
  "conductor",
  "performer",
  "orchestra",
  "producer",
] as const;

export type MusicArtistRole = (typeof MUSIC_ARTIST_ROLES)[number];

export const createReleaseGroupSchema = z.object({
  title: z.string().trim().min(1).max(300),
  primaryType: z.enum(MUSIC_RELEASE_PRIMARY_TYPES).default("album"),
  secondaryTypes: z.array(z.enum(MUSIC_RELEASE_SECONDARY_TYPES)).default([]),
  firstReleaseDate: z.string().trim().max(40).optional(),
  description: z.string().max(4000).optional(),
  musicbrainzReleaseGroupId: z.string().uuid().optional(),
});

export const createMusicPhysicalCopySchema = z.object({
  format: z.enum(MUSIC_PHYSICAL_FORMATS).default("vinyl_12"),
  edition: z.string().trim().max(200).optional(),
  location: z.string().trim().max(200).optional(),
  condition: z.string().trim().max(120).optional(),
  catalogNumber: z.string().trim().max(120).optional(),
  matrixRunout: z.string().trim().max(240).optional(),
  pressingCountry: z.string().trim().max(80).optional(),
  pressingYear: z.number().int().min(1877).max(2100).optional(),
  rpm: z.string().trim().max(32).optional(),
  colorVariant: z.string().trim().max(120).optional(),
  upcEan: z.string().trim().max(64).optional(),
  boxSetTitle: z.string().trim().max(200).optional(),
  isSigned: z.boolean().default(false),
  notes: z.string().max(2000).optional(),
});

export const logMusicListeningEventSchema = z.object({
  listenedSeconds: z.number().int().min(1).max(86400),
  durationSeconds: z.number().int().min(1).max(86400).optional(),
  source: z
    .enum(["web", "mobile", "opensubsonic", "import", "manual"])
    .default("web"),
  deviceId: z.string().trim().max(128).optional(),
  playedAt: z.string().datetime().optional(),
});

export const createClientAppCredentialSchema = z.object({
  label: z.string().trim().min(1).max(120),
  clientType: z
    .enum(["opensubsonic", "gpodder", "iptv", "opds"])
    .default("opensubsonic"),
  clientLogin: z.string().trim().min(2).max(64).optional(),
});

export interface MusicReleaseGroupPublic {
  id: string;
  slug: string;
  title: string;
  primaryType: MusicReleasePrimaryType;
  secondaryTypes: string[];
  firstReleaseDate: string | null;
  description: string | null;
  coverFileId: string | null;
  musicbrainzReleaseGroupId: string | null;
  releaseCount: number;
}

export interface MusicDiscPublic {
  id: string;
  albumId: string;
  discNumber: number;
  title: string | null;
  format: string | null;
  trackCount: number | null;
}

export interface MusicPhysicalCopyPublic {
  id: string;
  holdingId: string;
  format: string | null;
  edition: string | null;
  location: string | null;
  condition: string | null;
  catalogNumber: string | null;
  matrixRunout: string | null;
  pressingCountry: string | null;
  pressingYear: number | null;
  rpm: string | null;
  colorVariant: string | null;
  upcEan: string | null;
  boxSetTitle: string | null;
  isSigned: boolean;
  notes: string | null;
  createdAt: string;
}

export interface MusicListeningEventPublic {
  id: string;
  trackId: string | null;
  recordingId: string | null;
  albumId: string | null;
  listenedSeconds: number;
  durationSeconds: number | null;
  qualifying: boolean;
  source: string;
  deviceId: string | null;
  playedAt: string;
}

/**
 * Standard scrobbling / qualifying play threshold (ListenBrainz & Last.fm compatible):
 * At least 50% of track duration OR at least 240 seconds (4 minutes), and tracks
 * shorter than 30 seconds require at least 50% (minimum 10s).
 */
export function isQualifyingMusicPlay(
  listenedSeconds: number,
  durationSeconds: number | null | undefined,
): boolean {
  if (listenedSeconds <= 0) return false;
  if (listenedSeconds >= 240) return true;
  if (durationSeconds && durationSeconds > 0) {
    if (durationSeconds < 30) {
      return listenedSeconds >= Math.max(10, Math.ceil(durationSeconds * 0.5));
    }
    return listenedSeconds >= Math.ceil(durationSeconds * 0.5);
  }
  return listenedSeconds >= 30;
}
