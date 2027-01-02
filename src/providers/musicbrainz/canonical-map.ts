interface MusicBrainzArtistCredit {
  name?: string;
  joinphrase?: string;
  artist?: { id?: string; name?: string; "sort-name"?: string };
}

interface MusicBrainzTag {
  name?: string;
  count?: number;
}

export interface MusicBrainzReleaseGroup {
  id?: string;
  title?: string;
  "primary-type"?: string;
  "secondary-types"?: string[];
  "first-release-date"?: string;
  disambiguation?: string;
  "artist-credit"?: MusicBrainzArtistCredit[];
  tags?: MusicBrainzTag[];
}

export interface MusicBrainzRelease {
  id?: string;
  title?: string;
  date?: string;
  country?: string;
  barcode?: string | null;
  packaging?: string | null;
  disambiguation?: string;
  "artist-credit"?: MusicBrainzArtistCredit[];
  "release-group"?: MusicBrainzReleaseGroup;
  "label-info"?: Array<{
    "catalog-number"?: string | null;
    label?: { id?: string; name?: string } | null;
  }>;
  "cover-art-archive"?: {
    artwork?: boolean;
    front?: boolean;
    count?: number;
  };
  tags?: MusicBrainzTag[];
  media?: Array<{
    position?: number;
    title?: string;
    format?: string;
    "track-count"?: number;
    tracks?: Array<{
      id?: string;
      title?: string;
      length?: number;
      number?: string;
      position?: number;
      recording?: {
        id?: string;
        title?: string;
        length?: number;
        isrcs?: string[];
      };
    }>;
  }>;
}

export interface MusicBrainzRecording {
  id?: string;
  title?: string;
  length?: number;
  disambiguation?: string;
  isrcs?: string[];
  "artist-credit"?: MusicBrainzArtistCredit[];
  tags?: MusicBrainzTag[];
  releases?: Array<{
    id?: string;
    title?: string;
    date?: string;
  }>;
}

export interface MusicBrainzArtist {
  id?: string;
  name?: string;
  "sort-name"?: string;
  type?: string;
  country?: string;
  disambiguation?: string;
  "life-span"?: {
    begin?: string;
    end?: string | null;
  };
  tags?: MusicBrainzTag[];
}

function artistNames(credits?: MusicBrainzArtistCredit[]): string[] {
  if (!credits?.length) return [];
  return credits
    .map((c) => c.name ?? c.artist?.name)
    .filter((n): n is string => Boolean(n));
}

function topTags(tags?: MusicBrainzTag[]): string[] {
  if (!tags?.length) return [];
  return [...tags]
    .filter((t) => typeof t.name === "string" && t.name.trim().length > 0)
    .sort((a, b) => (b.count ?? 0) - (a.count ?? 0))
    .slice(0, 8)
    .map((t) => t.name!.trim());
}

export function coverArtArchiveUrl(
  kind: "release" | "release-group",
  mbid: string,
): string {
  return `https://coverartarchive.org/${kind}/${encodeURIComponent(mbid)}/front-500`;
}

export function releaseToPayload(
  release: MusicBrainzRelease,
): Record<string, unknown> {
  const payload: Record<string, unknown> = {};
  if (release.id) payload.musicbrainzReleaseId = release.id;
  if (release.title) payload.title = release.title;
  if (release.disambiguation) {
    payload.description = release.disambiguation;
    payload.editionLabel = release.disambiguation;
  }
  if (release.date) payload.releaseDate = release.date;
  if (release.country) payload.releaseCountry = release.country;
  if (release.barcode) payload.barcode = release.barcode;
  if (release.packaging) payload.packaging = release.packaging;

  const authors = artistNames(release["artist-credit"]);
  if (authors.length) {
    payload.authors = authors;
    payload.artists = authors;
  }

  const rg = release["release-group"];
  if (rg?.id) payload.musicbrainzReleaseGroupId = rg.id;
  if (rg?.["primary-type"]) {
    payload.releaseType = rg["primary-type"].toLowerCase();
  }
  if (rg?.["secondary-types"]?.length) {
    payload.secondaryTypes = rg["secondary-types"].map((s) =>
      s.toLowerCase().replace(/[\s-]+/g, "_"),
    );
  }

  const labelInfo = release["label-info"]?.[0];
  if (labelInfo?.label?.name) payload.recordLabel = labelInfo.label.name;
  if (labelInfo?.["catalog-number"]) {
    payload.catalogNumber = labelInfo["catalog-number"];
  }

  const genres = topTags(release.tags ?? rg?.tags);
  if (genres.length) payload.genres = genres;

  if (release.media?.length) {
    payload.totalDiscs = release.media.length;
    if (release.media[0]?.format) payload.mediaFormat = release.media[0].format;
  }

  if (release.id && release["cover-art-archive"]?.front !== false) {
    payload.coverUrl = coverArtArchiveUrl("release", release.id);
  } else if (rg?.id) {
    payload.coverUrl = coverArtArchiveUrl("release-group", rg.id);
  }

  const track = release.media?.[0]?.tracks?.[0];
  if (track?.length) {
    payload.runtime = Math.round(track.length / 1000);
  }

  return payload;
}

export function releaseGroupToPayload(
  rg: MusicBrainzReleaseGroup,
): Record<string, unknown> {
  const payload: Record<string, unknown> = {};
  if (rg.id) payload.musicbrainzReleaseGroupId = rg.id;
  if (rg.title) payload.title = rg.title;
  if (rg["first-release-date"]) payload.releaseDate = rg["first-release-date"];
  if (rg.disambiguation) payload.description = rg.disambiguation;
  if (rg["primary-type"])
    payload.releaseType = rg["primary-type"].toLowerCase();
  if (rg["secondary-types"]?.length) {
    payload.secondaryTypes = rg["secondary-types"].map((s) =>
      s.toLowerCase().replace(/[\s-]+/g, "_"),
    );
  }
  const authors = artistNames(rg["artist-credit"]);
  if (authors.length) {
    payload.authors = authors;
    payload.artists = authors;
  }
  const genres = topTags(rg.tags);
  if (genres.length) payload.genres = genres;
  if (rg.id) payload.coverUrl = coverArtArchiveUrl("release-group", rg.id);
  return payload;
}

export function recordingToPayload(
  recording: MusicBrainzRecording,
): Record<string, unknown> {
  const payload: Record<string, unknown> = {};
  if (recording.id) payload.musicbrainzRecordingId = recording.id;
  if (recording.title) payload.title = recording.title;
  if (recording.disambiguation) payload.description = recording.disambiguation;
  if (recording.length) payload.runtime = Math.round(recording.length / 1000);
  if (recording.isrcs?.[0]) payload.isrc = recording.isrcs[0];

  const authors = artistNames(recording["artist-credit"]);
  if (authors.length) {
    payload.authors = authors;
    payload.artists = authors;
  }

  const genres = topTags(recording.tags);
  if (genres.length) payload.genres = genres;

  const release = recording.releases?.[0];
  if (release?.title) payload.album = release.title;
  if (release?.date) payload.releaseDate = release.date;

  return payload;
}

export function artistToPayload(
  artist: MusicBrainzArtist,
): Record<string, unknown> {
  const payload: Record<string, unknown> = {};
  if (artist.id) payload.musicbrainzArtistId = artist.id;
  if (artist.name) payload.name = artist.name;
  if (artist["sort-name"]) payload.sortName = artist["sort-name"];
  if (artist.type) payload.artistType = artist.type.toLowerCase();
  if (artist.country) payload.country = artist.country;
  if (artist.disambiguation) payload.bio = artist.disambiguation;
  const beginYear = artist["life-span"]?.begin?.slice(0, 4);
  if (beginYear && /^\d{4}$/.test(beginYear)) {
    payload.beginYear = Number(beginYear);
  }
  const endYear = artist["life-span"]?.end?.slice(0, 4);
  if (endYear && /^\d{4}$/.test(endYear)) {
    payload.endYear = Number(endYear);
  }
  const genres = topTags(artist.tags);
  if (genres.length) payload.genres = genres;
  return payload;
}
