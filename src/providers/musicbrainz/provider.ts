import {
  releaseToPayload,
  recordingToPayload,
  type MusicBrainzRelease,
  type MusicBrainzRecording,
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

const USER_AGENT = "Feylore/1.0";
const API_BASE = "https://musicbrainz.org/ws/2";

async function fetchRelease(
  releaseId: string,
): Promise<MusicBrainzRelease | null> {
  try {
    return await outboundFetchJson<MusicBrainzRelease>(
      `${API_BASE}/release/${encodeURIComponent(releaseId)}?inc=artist-credits+recordings&fmt=json`,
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
      `${API_BASE}/recording/${encodeURIComponent(recordingId)}?inc=artist-credits+releases&fmt=json`,
      { headers: { "User-Agent": USER_AGENT } },
    );
  } catch (error) {
    if (!(error instanceof OutboundFetchError && error.status === 404))
      throw error;
    return null;
  }
}

export const musicbrainzProvider: MetadataProvider = {
  datasets: musicbrainzDatasets,
  key: musicbrainzDescriptor.id,
  contractVersion: METADATA_PROVIDER_CONTRACT,
  infrastructure: {
    concurrency: 1,
    minIntervalMs: 1000,
    requestsPerWindow: 60,
    dailyBudget: 5000,
  },
  requirements: { minIntervalMs: 1000 },
  plugin: {
    version: "1.0.0",
    upstreamId: "musicbrainz",
    lookupMethods: ["identifier"],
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
      if (release.id && release.id !== releaseId)
        throw new SyntaxError(
          "MusicBrainz returned a different release identifier",
        );
      return {
        externalId: release.id ?? releaseId,
        payload: releaseToPayload(release),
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
      if (recording.id && recording.id !== recordingId)
        throw new SyntaxError(
          "MusicBrainz returned a different recording identifier",
        );
      return {
        externalId: recording.id ?? recordingId,
        payload: recordingToPayload(recording),
      };
    }

    return null;
  },
};
