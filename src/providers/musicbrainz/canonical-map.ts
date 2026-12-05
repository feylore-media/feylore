interface MusicBrainzArtistCredit {
  name?: string;
  artist?: { id?: string; name?: string };
}

export interface MusicBrainzRelease {
  id?: string;
  title?: string;
  date?: string;
  disambiguation?: string;
  "artist-credit"?: MusicBrainzArtistCredit[];
  "release-group"?: { "primary-type"?: string };
  media?: Array<{
    tracks?: Array<{
      title?: string;
      length?: number;
      number?: string;
    }>;
  }>;
}

export interface MusicBrainzRecording {
  id?: string;
  title?: string;
  length?: number;
  disambiguation?: string;
  "artist-credit"?: MusicBrainzArtistCredit[];
  releases?: Array<{
    id?: string;
    title?: string;
    date?: string;
  }>;
}

function artistNames(credits?: MusicBrainzArtistCredit[]): string[] {
  if (!credits?.length) return [];
  return credits
    .map((c) => c.name ?? c.artist?.name)
    .filter((n): n is string => Boolean(n));
}

export function releaseToPayload(
  release: MusicBrainzRelease,
): Record<string, unknown> {
  const payload: Record<string, unknown> = {};
  if (release.title) payload.title = release.title;
  if (release.disambiguation) payload.description = release.disambiguation;
  if (release.date) payload.releaseDate = release.date;

  const authors = artistNames(release["artist-credit"]);
  if (authors.length) payload.authors = authors;

  const primaryType = release["release-group"]?.["primary-type"];
  if (primaryType) payload.genres = [primaryType];

  const track = release.media?.[0]?.tracks?.[0];
  if (track?.length) {
    payload.runtime = Math.round(track.length / 1000);
  }

  return payload;
}

export function recordingToPayload(
  recording: MusicBrainzRecording,
): Record<string, unknown> {
  const payload: Record<string, unknown> = {};
  if (recording.title) payload.title = recording.title;
  if (recording.disambiguation) payload.description = recording.disambiguation;
  if (recording.length) payload.runtime = Math.round(recording.length / 1000);

  const authors = artistNames(recording["artist-credit"]);
  if (authors.length) payload.authors = authors;

  const release = recording.releases?.[0];
  if (release?.title) payload.album = release.title;
  if (release?.date) payload.releaseDate = release.date;

  return payload;
}
