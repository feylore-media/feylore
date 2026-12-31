import { z } from "zod";
import { slugStatusSchema } from "./media-identity.js";
import type { PlaybackLocator } from "./playback.js";

export const MUSIC_IMPORT_FILE_LIMIT = 50;

export const musicImportSchema = z.object({
  targetLibraryId: z.uuid().optional(),
  fileIds: z.array(z.string().uuid()).min(1).max(MUSIC_IMPORT_FILE_LIMIT),
});

export const ALBUM_SORT_FIELDS = [
  "title",
  "addedAt",
  "updatedAt",
  "artist",
  "releaseDate",
] as const;

export type AlbumSortField = (typeof ALBUM_SORT_FIELDS)[number];

export const albumListQuerySchema = z.object({
  q: z.string().optional(),
  artist: z.string().optional(),
  genre: z.string().optional(),
  releaseType: z.string().optional(),
  groupByReleaseGroup: z
    .enum(["true", "false"])
    .optional()
    .transform((v) => (v === undefined ? undefined : v === "true")),
  favorite: z
    .enum(["true", "false"])
    .optional()
    .transform((v) => (v === undefined ? undefined : v === "true")),
  view: z.enum(["all", "recent"]).optional(),
  sort: z.enum(ALBUM_SORT_FIELDS).default("title"),
  order: z.enum(["asc", "desc"]).default("asc"),
  cursor: z.string().optional(),
  limit: z.coerce.number().min(1).max(100).default(50),
});

export type AlbumListQuery = z.infer<typeof albumListQuerySchema>;

export const trackListQuerySchema = z.object({
  q: z.string().optional(),
  artist: z.string().optional(),
  genre: z.string().optional(),
  favorite: z
    .enum(["true", "false"])
    .optional()
    .transform((v) => (v === undefined ? undefined : v === "true")),
  lossless: z
    .enum(["true", "false"])
    .optional()
    .transform((v) => (v === undefined ? undefined : v === "true")),
  sort: z
    .enum(["title", "artist", "album", "duration", "addedAt"])
    .default("title"),
  order: z.enum(["asc", "desc"]).default("asc"),
  limit: z.coerce.number().int().min(1).max(200).default(50),
  offset: z.coerce.number().int().min(0).default(0),
});

export type TrackListQuery = z.infer<typeof trackListQuerySchema>;

export const artistListQuerySchema = z.object({
  q: z.string().trim().max(200).optional(),
  sort: z.enum(["name", "addedAt"]).default("name"),
  order: z.enum(["asc", "desc"]).default("asc"),
  cursor: z.coerce.number().int().min(0).max(1_000_000).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});

export type ArtistListQuery = z.infer<typeof artistListQuerySchema>;

export const createAlbumSchema = z.object({
  title: z.string().min(1),
  subtitle: z.string().optional(),
  description: z.string().optional(),
  releaseDate: z.string().optional(),
  releaseGroupId: z.string().length(6).optional(),
  releaseType: z
    .enum(["album", "ep", "single", "broadcast", "other"])
    .optional(),
  secondaryTypes: z.array(z.string().min(1)).optional(),
  editionLabel: z.string().optional(),
  releaseCountry: z.string().optional(),
  recordLabel: z.string().optional(),
  catalogNumber: z.string().optional(),
  barcode: z.string().optional(),
  mediaFormat: z.string().optional(),
  packaging: z.string().optional(),
  isCompilation: z.boolean().optional(),
  isVariousArtists: z.boolean().optional(),
  totalDiscs: z.number().int().min(1).max(99).optional(),
  musicbrainzReleaseId: z.string().uuid().optional(),
  artistIds: z.array(z.string().length(6)).optional(),
  artistNames: z.array(z.string().min(1)).optional(),
  genres: z.array(z.string().min(1)).optional(),
});

export const updateAlbumSchema = createAlbumSchema.partial();

export const setAlbumArtistsSchema = z.object({
  artistIds: z.array(z.string().length(6)),
});

export const setAlbumGenresSchema = z.object({
  genres: z.array(z.string().min(1)),
});

export const favoriteUpdateSchema = z.object({
  favorite: z.boolean(),
});

export const createPlaylistSchema = z.object({
  name: z.string().min(1),
  description: z.string().optional(),
});

export const updatePlaylistSchema = createPlaylistSchema.partial();

export const playlistTrackMutationSchema = z.object({
  trackId: z.string().uuid(),
});

export const playlistReorderSchema = z
  .object({
    trackIds: z.array(z.string().uuid()).min(1).optional(),
    entryIds: z.array(z.string().uuid()).min(1).optional(),
  })
  .refine((v) => Boolean(v.entryIds?.length || v.trackIds?.length), {
    message: "entryIds or trackIds is required",
  });

export interface AlbumPublic {
  id: string;
  slug: string;
  slugStatus: z.infer<typeof slugStatusSchema>;
  releaseGroupId?: string | null;
  title: string;
  subtitle: string | null;
  description: string | null;
  releaseDate: string | null;
  releaseType?: string;
  secondaryTypes?: string[];
  editionLabel?: string | null;
  releaseCountry?: string | null;
  recordLabel?: string | null;
  catalogNumber?: string | null;
  barcode?: string | null;
  mediaFormat?: string | null;
  packaging?: string | null;
  isCompilation?: boolean;
  isVariousArtists?: boolean;
  totalDiscs?: number;
  musicbrainzReleaseId?: string | null;
  coverFileId: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface ArtistPublic {
  id: string;
  slug: string;
  slugStatus: z.infer<typeof slugStatusSchema>;
  name: string;
  sortName: string | null;
  bio?: string | null;
  country?: string | null;
  beginYear?: number | null;
  endYear?: number | null;
  artistType?: string | null;
  musicbrainzArtistId?: string | null;
  coverFileId?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface TrackPublic {
  id: string;
  albumId: string;
  discId?: string | null;
  recordingId?: string | null;
  slug: string;
  title: string;
  artistCreditText?: string | null;
  discNumber: number | null;
  trackNumber: number | null;
  durationSeconds: number | null;
  isrc?: string | null;
  musicbrainzRecordingId?: string | null;
  replaygainTrackGainDb?: number | null;
  replaygainTrackPeak?: number | null;
  replaygainAlbumGainDb?: number | null;
  replaygainAlbumPeak?: number | null;
  lyrics?: string | null;
  lyricsSynced?: boolean;
  codec?: string | null;
  lossless?: boolean | null;
  sampleRate?: number | null;
  bitDepth?: number | null;
  bitrateKbps?: number | null;
  channels?: number | null;
  representationId: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface AlbumListItem extends AlbumPublic {
  artists: string[];
  genres: string[];
  favorite: boolean;
  addedAt: string | null;
  trackCount: number;
  editionCount?: number;
}

export interface TrackListItem extends TrackPublic {
  playlistEntryId?: string;
  albumTitle: string;
  albumSlug: string;
  artists: string[];
  favorite?: boolean;
  playCount?: number;
  artworkUrl?: string;
}

export interface AlbumDetail extends AlbumPublic {
  artists: ArtistPublic[];
  genres: string[];
  discs?: Array<{
    id: string;
    discNumber: number;
    title: string | null;
    format: string | null;
    trackCount: number | null;
  }>;
  alternateReleases?: Array<{
    id: string;
    slug: string;
    title: string;
    editionLabel: string | null;
    releaseDate: string | null;
    releaseCountry: string | null;
    mediaFormat: string | null;
    recordLabel: string | null;
    catalogNumber: string | null;
  }>;
  tracks: TrackListItem[];
  userState: {
    favorite: boolean;
  };
}

export interface ArtistDetail extends ArtistPublic {
  albums: AlbumListItem[];
  topTracks?: TrackListItem[];
  relatedArtists?: ArtistPublic[];
}

export interface PlaylistPublic {
  id: string;
  slug: string;
  name: string;
  description: string | null;
  trackCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface PlaylistDetail extends PlaylistPublic {
  tracks: TrackListItem[];
}

export interface TrackDetail extends TrackListItem {
  userState: {
    favorite: boolean;
    progress: PlaybackLocator | null;
    progressRepresentationId: string | null;
  };
}
