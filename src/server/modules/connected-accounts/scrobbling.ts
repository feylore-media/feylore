import { createHash } from "node:crypto";
import { eq } from "drizzle-orm";
import type { Database } from "../../db/client.js";
import * as schema from "../../db/schema.js";
import type { ConnectedAccountsService } from "./service.js";
import { outboundFetch } from "../metadata/outbound-fetch.js";

const LISTENBRAINZ_API = "https://api.listenbrainz.org/1";
const LASTFM_API = "https://ws.audioscrobbler.com/2.0/";
const USER_AGENT = "Feylore/1.0 (https://github.com/feylore/feylore)";

export interface ScrobblePayload {
  eventId?: string;
  trackTitle: string;
  artistName: string;
  albumName?: string | null;
  durationSeconds?: number | null;
  playedAtUnix: number;
  musicbrainzRecordingId?: string | null;
  musicbrainzReleaseId?: string | null;
  mode: "scrobble" | "now_playing";
}

export interface ScrobbleDispatchResult {
  listenbrainz?: "sent" | "skipped" | "error";
  lastfm?: "sent" | "skipped" | "error";
  errors: Record<string, string>;
}

export function buildLastfmSignature(
  params: Record<string, string>,
  apiSecret: string,
): string {
  const keys = Object.keys(params)
    .filter((k) => k !== "format" && k !== "callback")
    .sort();
  const base = keys.map((k) => `${k}${params[k]}`).join("") + apiSecret;
  return createHash("md5").update(base, "utf8").digest("hex");
}

/**
 * Submits a qualifying listen or "playing now" event to ListenBrainz using the
 * user's own personal user token (never instance metadata credentials).
 */
export async function submitListenBrainzListen(
  userToken: string,
  payload: ScrobblePayload,
): Promise<void> {
  const trackMetadata: Record<string, unknown> = {
    artist_name: payload.artistName,
    track_name: payload.trackTitle,
    ...(payload.albumName ? { release_name: payload.albumName } : {}),
    additional_info: {
      media_player: "Feylore",
      submission_client: "Feylore",
      ...(payload.durationSeconds
        ? { duration_ms: payload.durationSeconds * 1000 }
        : {}),
      ...(payload.musicbrainzRecordingId
        ? { recording_mbid: payload.musicbrainzRecordingId }
        : {}),
      ...(payload.musicbrainzReleaseId
        ? { release_mbid: payload.musicbrainzReleaseId }
        : {}),
    },
  };

  const body =
    payload.mode === "now_playing"
      ? {
          listen_type: "playing_now",
          payload: [{ track_metadata: trackMetadata }],
        }
      : {
          listen_type: "single",
          payload: [
            {
              listened_at: payload.playedAtUnix,
              track_metadata: trackMetadata,
            },
          ],
        };

  const res = await outboundFetch(`${LISTENBRAINZ_API}/submit-listens`, {
    method: "POST",
    headers: {
      Authorization: `Token ${userToken}`,
      "Content-Type": "application/json",
      "User-Agent": USER_AGENT,
    },
    body: JSON.stringify(body),
  });
  if (res.status < 200 || res.status >= 300) {
    throw new Error(`ListenBrainz returned HTTP ${res.status}`);
  }
}

/**
 * Submits a qualifying scrobble or now-playing announcement to Last.fm Web
 * Services 2.0 using the user's personal session key and instance app key/secret.
 */
export async function submitLastfmScrobble(
  sessionKey: string,
  apiKey: string,
  apiSecret: string,
  payload: ScrobblePayload,
): Promise<void> {
  const params: Record<string, string> = {
    method:
      payload.mode === "now_playing"
        ? "track.updateNowPlaying"
        : "track.scrobble",
    api_key: apiKey,
    sk: sessionKey,
    artist: payload.artistName,
    track: payload.trackTitle,
    ...(payload.albumName ? { album: payload.albumName } : {}),
    ...(payload.durationSeconds
      ? { duration: String(Math.round(payload.durationSeconds)) }
      : {}),
    ...(payload.mode === "scrobble"
      ? { timestamp: String(payload.playedAtUnix) }
      : {}),
    ...(payload.musicbrainzRecordingId
      ? { mbid: payload.musicbrainzRecordingId }
      : {}),
  };
  const apiSig = buildLastfmSignature(params, apiSecret);
  const form = new URLSearchParams({
    ...params,
    api_sig: apiSig,
    format: "json",
  });

  const res = await outboundFetch(LASTFM_API, {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
      "User-Agent": USER_AGENT,
    },
    body: form.toString(),
  });
  if (res.status < 200 || res.status >= 300) {
    throw new Error(`Last.fm returned HTTP ${res.status}`);
  }
}

/**
 * Personal Scrobbling Dispatcher built strictly on ConnectedAccountsService.
 * Respects per-user consent (`syncPreferences.scrobble` must be `export_only` or `two_way`),
 * instance enablement, and records per-event scrobble state for duplicate prevention.
 */
export class PersonalScrobbleService {
  constructor(
    private readonly db: Database,
    private readonly connectedAccounts: ConnectedAccountsService,
  ) {}

  async dispatch(
    userId: string,
    payload: ScrobblePayload,
  ): Promise<ScrobbleDispatchResult> {
    const result: ScrobbleDispatchResult = { errors: {} };
    const allowsExport = (dir: string | undefined) =>
      dir === "export_only" || dir === "two_way";
    const prefKey = payload.mode === "now_playing" ? "now_playing" : "scrobble";

    // 1. ListenBrainz
    const lb = await this.connectedAccounts.getOperationalAccount(
      userId,
      "listenbrainz",
    );
    if (lb && allowsExport(lb.syncPreferences[prefKey])) {
      try {
        await submitListenBrainzListen(lb.credentials.accessToken, payload);
        result.listenbrainz = "sent";
        await this.connectedAccounts.recordSyncOutcome(lb.id, { error: null });
      } catch (err) {
        result.listenbrainz = "error";
        const msg = err instanceof Error ? err.message : "ListenBrainz error";
        result.errors.listenbrainz = msg;
        await this.connectedAccounts.recordSyncOutcome(lb.id, { error: msg });
      }
    } else {
      result.listenbrainz = "skipped";
    }

    // 2. Last.fm (uses user's personal session key + optional instance app credentials)
    const lfm = await this.connectedAccounts.getOperationalAccount(
      userId,
      "lastfm",
    );
    const lfmApiKey = process.env.LASTFM_API_KEY?.trim();
    const lfmApiSecret = process.env.LASTFM_API_SECRET?.trim();
    if (
      lfm &&
      allowsExport(lfm.syncPreferences[prefKey]) &&
      lfmApiKey &&
      lfmApiSecret
    ) {
      try {
        await submitLastfmScrobble(
          lfm.credentials.accessToken,
          lfmApiKey,
          lfmApiSecret,
          payload,
        );
        result.lastfm = "sent";
        await this.connectedAccounts.recordSyncOutcome(lfm.id, { error: null });
      } catch (err) {
        result.lastfm = "error";
        const msg = err instanceof Error ? err.message : "Last.fm error";
        result.errors.lastfm = msg;
        await this.connectedAccounts.recordSyncOutcome(lfm.id, { error: msg });
      }
    } else {
      result.lastfm = "skipped";
    }

    // Persist per-event scrobble delivery state for duplicate prevention & audit
    if (payload.eventId) {
      await this.db
        .update(schema.musicListeningEvents)
        .set({
          scrobbleStateJson: {
            listenbrainz: result.listenbrainz,
            lastfm: result.lastfm,
            dispatchedAt: new Date().toISOString(),
            ...(Object.keys(result.errors).length > 0
              ? { errors: result.errors }
              : {}),
          },
        })
        .where(eq(schema.musicListeningEvents.id, payload.eventId));
    }

    return result;
  }
}
