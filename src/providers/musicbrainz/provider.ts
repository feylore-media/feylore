import {
  artistToPayload,
  recordingToPayload,
  releaseGroupToPayload,
  releaseToPayload,
  type MusicBrainzArtist,
  type MusicBrainzRecording,
  type MusicBrainzRelease,
  type MusicBrainzReleaseGroup,
} from "./canonical-map.js";
import {
  METADATA_PROVIDER_CONTRACT,
  type MetadataFetchContext,
  type MetadataProvider,
} from "../../shared/metadata-contract/index.js";
import {
  outboundFetchJson,
  OutboundFetchError,
} from "../../server/modules/metadata/outbound-fetch.js";
import { musicbrainzDescriptor } from "./descriptor.js";
import { musicbrainzDatasets } from "./dataset.js";

const USER_AGENT = "Feylore/1.0 (https://github.com/feylore/feylore)";
const API_BASE = "https://musicbrainz.org/ws/2";

function escapeLucene(value: string): string {
  return value.replace(/([+\-&|!(){}[\]^"~*?:\\/])/g, "\\$1").trim();
}

async function fetchRelease(
  releaseId: string,
): Promise<MusicBrainzRelease | null> {
  try {
    return await outboundFetchJson<MusicBrainzRelease>(
      `${API_BASE}/release/${encodeURIComponent(releaseId)}?inc=artist-credits+recordings+release-groups+labels+tags&fmt=json`,
      { headers: { "User-Agent": USER_AGENT } },
    );
  } catch (error) {
    if (!(error instanceof OutboundFetchError && error.status === 404))
      throw error;
    return null;
  }
}

async function fetchReleaseGroup(
  releaseGroupId: string,
): Promise<MusicBrainzReleaseGroup | null> {
  try {
    return await outboundFetchJson<MusicBrainzReleaseGroup>(
      `${API_BASE}/release-group/${encodeURIComponent(releaseGroupId)}?inc=artist-credits+tags&fmt=json`,
      { headers: { "User-Agent": USER_AGENT } },
    );
  } catch (error) {
    if (!(error instanceof OutboundFetchError && error.status === 404))
      throw error;
    return null;
  }
}

async function fetchRecording(
  recordingId: string,
): Promise<MusicBrainzRecording | null> {
  try {
    return await outboundFetchJson<MusicBrainzRecording>(
      `${API_BASE}/recording/${encodeURIComponent(recordingId)}?inc=artist-credits+releases+isrcs+tags&fmt=json`,
      { headers: { "User-Agent": USER_AGENT } },
    );
  } catch (error) {
    if (!(error instanceof OutboundFetchError && error.status === 404))
      throw error;
    return null;
  }
}

async function fetchArtist(
  artistId: string,
): Promise<MusicBrainzArtist | null> {
  try {
    return await outboundFetchJson<MusicBrainzArtist>(
      `${API_BASE}/artist/${encodeURIComponent(artistId)}?inc=tags&fmt=json`,
      { headers: { "User-Agent": USER_AGENT } },
    );
  } catch (error) {
    if (!(error instanceof OutboundFetchError && error.status === 404))
      throw error;
    return null;
  }
}

export async function searchMusicBrainzReleases(
  title: string,
  artist?: string,
  limit = 5,
): Promise<MusicBrainzRelease[]> {
  const parts = [`release:"${escapeLucene(title)}"`];
  if (artist?.trim()) parts.push(`artist:"${escapeLucene(artist)}"`);
  const q = encodeURIComponent(parts.join(" AND "));
  const res = await outboundFetchJson<{ releases?: MusicBrainzRelease[] }>(
    `${API_BASE}/release/?query=${q}&limit=${Math.min(10, Math.max(1, limit))}&fmt=json`,
    { headers: { "User-Agent": USER_AGENT } },
  );
  return res.releases ?? [];
}

export async function searchMusicBrainzArtists(
  name: string,
  limit = 5,
): Promise<MusicBrainzArtist[]> {
  const q = encodeURIComponent(`artist:"${escapeLucene(name)}"`);
  const res = await outboundFetchJson<{ artists?: MusicBrainzArtist[] }>(
    `${API_BASE}/artist/?query=${q}&limit=${Math.min(10, Math.max(1, limit))}&fmt=json`,
    { headers: { "User-Agent": USER_AGENT } },
  );
  return res.artists ?? [];
}

export const musicbrainzProvider: MetadataProvider = {
  datasets: musicbrainzDatasets,
  key: musicbrainzDescriptor.id,
  contractVersion: METADATA_PROVIDER_CONTRACT,
  infrastructure: {
    concurrency: 1,
    minIntervalMs: 1100,
    requestsPerWindow: 50,
    dailyBudget: 5000,
  },
  requirements: { minIntervalMs: 1100 },
  plugin: {
    version: "2.0.0",
    upstreamId: "musicbrainz",
    lookupMethods: ["identifier", "search"],
  },
  descriptor: { ...musicbrainzDescriptor, implemented: true },
  async fetch(context: MetadataFetchContext) {
    const hints = context.hints ?? {};

    const releaseId =
      typeof hints.musicbrainzReleaseId === "string"
        ? hints.musicbrainzReleaseId
        : typeof hints.releaseId === "string"
          ? hints.releaseId
          : undefined;

    if (releaseId) {
      const release = await fetchRelease(releaseId);
      if (!release) return null;
      if (release.id && release.id !== releaseId) {
        throw new SyntaxError(
          "MusicBrainz returned a different release identifier",
        );
      }
      return {
        externalId: release.id ?? releaseId,
        payload: releaseToPayload(release),
      };
    }

    const releaseGroupId =
      typeof hints.musicbrainzReleaseGroupId === "string"
        ? hints.musicbrainzReleaseGroupId
        : undefined;
    if (releaseGroupId) {
      const rg = await fetchReleaseGroup(releaseGroupId);
      if (!rg) return null;
      return {
        externalId: rg.id ?? releaseGroupId,
        payload: releaseGroupToPayload(rg),
      };
    }

    const recordingId =
      typeof hints.musicbrainzRecordingId === "string"
        ? hints.musicbrainzRecordingId
        : typeof hints.recordingId === "string"
          ? hints.recordingId
          : undefined;

    if (recordingId) {
      const recording = await fetchRecording(recordingId);
      if (!recording) return null;
      if (recording.id && recording.id !== recordingId) {
        throw new SyntaxError(
          "MusicBrainz returned a different recording identifier",
        );
      }
      return {
        externalId: recording.id ?? recordingId,
        payload: recordingToPayload(recording),
      };
    }

    const artistId =
      typeof hints.musicbrainzArtistId === "string"
        ? hints.musicbrainzArtistId
        : undefined;
    if (artistId) {
      const artist = await fetchArtist(artistId);
      if (!artist) return null;
      return {
        externalId: artist.id ?? artistId,
        payload: artistToPayload(artist),
      };
    }

    // Title + Artist search fallback (only when explicit search hints are supplied)
    const title =
      typeof hints.title === "string" && hints.title.trim()
        ? hints.title.trim()
        : undefined;
    const artist =
      typeof hints.artist === "string" && hints.artist.trim()
        ? hints.artist.trim()
        : Array.isArray(hints.authors) && typeof hints.authors[0] === "string"
          ? hints.authors[0]
          : undefined;

    if (title) {
      const matches = await searchMusicBrainzReleases(title, artist, 1);
      const best = matches[0];
      if (!best?.id) return null;
      return {
        externalId: best.id,
        payload: releaseToPayload(best),
      };
    }

    if (artist && context.subjectType === "artist") {
      const matches = await searchMusicBrainzArtists(artist, 1);
      const best = matches[0];
      if (!best?.id) return null;
      return {
        externalId: best.id,
        payload: artistToPayload(best),
      };
    }

    return null;
  },
};
