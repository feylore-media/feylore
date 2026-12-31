import {
  outboundFetchJson,
  OutboundFetchError,
} from "../metadata/outbound-fetch.js";

const LRCLIB_BASE = "https://lrclib.net/api";
const USER_AGENT = "Feylore/1.0 (https://github.com/feylore/feylore)";
const MAX_LYRIC_LENGTH = 256 * 1024;

export interface LrclibResult {
  id: number;
  trackName: string;
  artistName: string;
  albumName?: string;
  duration?: number;
  instrumental?: boolean;
  plainLyrics?: string | null;
  syncedLyrics?: string | null;
}

export interface ParsedLyricLine {
  timeSeconds: number;
  text: string;
}

/**
 * Fetches synchronized (LRC) or plain lyrics from LRCLIB (open, keyless API).
 * Returns null if not found or unavailable — never blocks playback or registration.
 */
export async function fetchLyricsFromLrclib(query: {
  trackName: string;
  artistName: string;
  albumName?: string | null;
  durationSeconds?: number | null;
}): Promise<{
  lyrics: string;
  lyricsSynced: boolean;
  instrumental: boolean;
} | null> {
  const params = new URLSearchParams();
  params.set("track_name", query.trackName.trim());
  params.set("artist_name", query.artistName.trim());
  if (query.albumName?.trim()) params.set("album_name", query.albumName.trim());
  if (query.durationSeconds && query.durationSeconds > 0) {
    params.set("duration", String(Math.round(query.durationSeconds)));
  }

  try {
    const res = await outboundFetchJson<LrclibResult>(
      `${LRCLIB_BASE}/get?${params.toString()}`,
      { headers: { "User-Agent": USER_AGENT } },
    );
    if (res.instrumental) {
      return {
        lyrics: "[Instrumental]",
        lyricsSynced: false,
        instrumental: true,
      };
    }
    if (typeof res.syncedLyrics === "string" && res.syncedLyrics.trim()) {
      return {
        lyrics: res.syncedLyrics.trim().slice(0, MAX_LYRIC_LENGTH),
        lyricsSynced: true,
        instrumental: false,
      };
    }
    if (typeof res.plainLyrics === "string" && res.plainLyrics.trim()) {
      return {
        lyrics: res.plainLyrics.trim().slice(0, MAX_LYRIC_LENGTH),
        lyricsSynced: false,
        instrumental: false,
      };
    }
    return null;
  } catch (err) {
    if (err instanceof OutboundFetchError && err.status === 404) return null;
    throw err;
  }
}

/**
 * Parses standard LRC timestamps (`[mm:ss.xx]` or `[mm:ss.xxx]`) into sorted cues.
 */
export function parseSyncedLrc(lrc: string): ParsedLyricLine[] {
  const lines: ParsedLyricLine[] = [];
  for (const rawLine of lrc.split(/\r?\n/)) {
    const timestamps: number[] = [];
    const text = rawLine
      .replace(/\[(\d{1,2}):(\d{2})(?:\.(\d{1,3}))?\]/g, (_, m, s, ms) => {
        const mins = Number(m);
        const secs = Number(s);
        const frac = ms ? Number(ms.padEnd(3, "0")) / 1000 : 0;
        timestamps.push(mins * 60 + secs + frac);
        return "";
      })
      .trim();
    if (timestamps.length === 0) continue;
    for (const timeSeconds of timestamps) {
      lines.push({ timeSeconds, text });
    }
  }
  lines.sort((a, b) => a.timeSeconds - b.timeSeconds);
  return lines;
}
