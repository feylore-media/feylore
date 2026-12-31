import type { PlaylistDetail, TrackListItem } from "../../../shared/music.js";

export const MAX_PLAYLIST_IMPORT_BYTES = 2 * 1024 * 1024;
export const MAX_PLAYLIST_IMPORT_ENTRIES = 5000;

export interface ParsedPlaylistEntry {
  rawTitle: string;
  artist?: string;
  title: string;
  album?: string;
  durationSeconds?: number;
  musicbrainzRecordingId?: string;
  isrc?: string;
}

function escapeXml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function unescapeXml(value: string): string {
  return value
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, "&");
}

/**
 * Exports a Feylore playlist to M3U8 format preserving duplicate entries and
 * exact ordering without exposing raw host filesystem paths.
 */
export function exportPlaylistM3u(playlist: PlaylistDetail): string {
  const lines = [
    "#EXTM3U",
    `#PLAYLIST:${playlist.name.replace(/[\r\n]+/g, " ")}`,
  ];
  for (const track of playlist.tracks) {
    const duration = track.durationSeconds ?? -1;
    const artist = track.artists.join(", ") || "Unknown Artist";
    const title = track.title.replace(/[\r\n]+/g, " ");
    lines.push(`#EXTINF:${duration},${artist} - ${title}`);
    if (track.musicbrainzRecordingId) {
      lines.push(`#EXT-FEYLORE-MBID:${track.musicbrainzRecordingId}`);
    }
    if (track.isrc) {
      lines.push(`#EXT-FEYLORE-ISRC:${track.isrc}`);
    }
    lines.push(`feylore://track/${track.id}`);
  }
  return `${lines.join("\n")}\n`;
}

/**
 * Exports a Feylore playlist to XSPF XML format preserving duplicate entries
 * and exact ordering without exposing host filesystem paths.
 */
export function exportPlaylistXspf(playlist: PlaylistDetail): string {
  const tracksXml = playlist.tracks
    .map((track) => {
      const parts = [
        `      <identifier>feylore:track:${escapeXml(track.id)}</identifier>`,
        `      <title>${escapeXml(track.title)}</title>`,
      ];
      if (track.artists.length > 0) {
        parts.push(
          `      <creator>${escapeXml(track.artists.join(", "))}</creator>`,
        );
      }
      if (track.albumTitle) {
        parts.push(`      <album>${escapeXml(track.albumTitle)}</album>`);
      }
      if (track.durationSeconds && track.durationSeconds > 0) {
        parts.push(
          `      <duration>${track.durationSeconds * 1000}</duration>`,
        );
      }
      if (track.musicbrainzRecordingId) {
        parts.push(
          `      <meta rel="https://musicbrainz.org/recording">${escapeXml(track.musicbrainzRecordingId)}</meta>`,
        );
      }
      return `    <track>\n${parts.join("\n")}\n    </track>`;
    })
    .join("\n");

  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<playlist version="1" xmlns="http://xspf.org/ns/0/">',
    `  <title>${escapeXml(playlist.name)}</title>`,
    playlist.description
      ? `  <annotation>${escapeXml(playlist.description)}</annotation>`
      : null,
    "  <trackList>",
    tracksXml,
    "  </trackList>",
    "</playlist>",
    "",
  ]
    .filter((line) => line !== null)
    .join("\n");
}

/**
 * Pure in-memory M3U/M3U8 parser. Never touches the filesystem or performs
 * network requests for imported location paths/URLs.
 */
export function parseM3uPlaylist(content: string): ParsedPlaylistEntry[] {
  const entries: ParsedPlaylistEntry[] = [];
  let pendingExtinf: {
    duration?: number;
    artist?: string;
    title: string;
    rawTitle: string;
  } | null = null;
  let pendingMbid: string | undefined;
  let pendingIsrc: string | undefined;

  for (const rawLine of content.split(/\r?\n/)) {
    if (entries.length >= MAX_PLAYLIST_IMPORT_ENTRIES) break;
    const line = rawLine.trim();
    if (!line) continue;

    if (line.startsWith("#EXTINF:")) {
      const match = line.match(/^#EXTINF:\s*(-?\d+)\s*,(.*)$/);
      if (match) {
        const dur = Number(match[1]);
        const label = (match[2] ?? "").trim();
        const dashIdx = label.indexOf(" - ");
        if (dashIdx > 0) {
          pendingExtinf = {
            duration: dur > 0 ? dur : undefined,
            artist: label.slice(0, dashIdx).trim(),
            title: label.slice(dashIdx + 3).trim(),
            rawTitle: label,
          };
        } else {
          pendingExtinf = {
            duration: dur > 0 ? dur : undefined,
            title: label,
            rawTitle: label,
          };
        }
      }
      continue;
    }

    if (line.startsWith("#EXT-FEYLORE-MBID:")) {
      pendingMbid = line.slice("#EXT-FEYLORE-MBID:".length).trim() || undefined;
      continue;
    }
    if (line.startsWith("#EXT-FEYLORE-ISRC:")) {
      pendingIsrc = line.slice("#EXT-FEYLORE-ISRC:".length).trim() || undefined;
      continue;
    }
    if (line.startsWith("#")) continue;

    // Non-comment entry line (treat purely as metadata hint — NEVER open as file/URL)
    if (pendingExtinf) {
      entries.push({
        rawTitle: pendingExtinf.rawTitle,
        artist: pendingExtinf.artist,
        title: pendingExtinf.title,
        durationSeconds: pendingExtinf.duration,
        musicbrainzRecordingId: pendingMbid,
        isrc: pendingIsrc,
      });
    } else {
      const base = line
        .replace(/^.*[\\/]/, "")
        .replace(/\.[a-z0-9]{2,5}$/i, "")
        .replace(/^\d{1,3}\s*[-._]\s*/, "")
        .trim();
      if (base) {
        const dashIdx = base.indexOf(" - ");
        entries.push({
          rawTitle: base,
          artist: dashIdx > 0 ? base.slice(0, dashIdx).trim() : undefined,
          title: dashIdx > 0 ? base.slice(dashIdx + 3).trim() : base,
          musicbrainzRecordingId: pendingMbid,
          isrc: pendingIsrc,
        });
      }
    }
    pendingExtinf = null;
    pendingMbid = undefined;
    pendingIsrc = undefined;
  }

  return entries;
}

/**
 * Pure in-memory XSPF XML parser. Never fetches remote locations or reads files.
 */
export function parseXspfPlaylist(content: string): ParsedPlaylistEntry[] {
  const entries: ParsedPlaylistEntry[] = [];
  const trackBlocks = content.match(/<track\b[^>]*>[\s\S]*?<\/track>/gi) ?? [];

  for (const block of trackBlocks) {
    if (entries.length >= MAX_PLAYLIST_IMPORT_ENTRIES) break;
    const tag = (name: string): string | undefined => {
      const m = block.match(
        new RegExp(`<${name}\\b[^>]*>([\\s\\S]*?)<\\/${name}>`, "i"),
      );
      return m?.[1] ? unescapeXml(m[1].trim()) : undefined;
    };
    const title = tag("title");
    if (!title) continue;
    const artist = tag("creator");
    const album = tag("album");
    const durMs = tag("duration");
    const durationSeconds =
      durMs && Number(durMs) > 0 ? Math.round(Number(durMs) / 1000) : undefined;
    const mbMatch = block.match(
      /<meta\b[^>]*musicbrainz\.org\/recording[^>]*>([\s\S]*?)<\/meta>/i,
    );
    entries.push({
      rawTitle: artist ? `${artist} - ${title}` : title,
      artist,
      title,
      album,
      durationSeconds,
      musicbrainzRecordingId: mbMatch?.[1]?.trim() || undefined,
    });
  }

  return entries;
}

function norm(s: string | undefined | null): string {
  return (s ?? "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Resolves parsed M3U/XSPF entries against the user's authorized library tracks,
 * preserving duplicates and exact ordering and reporting unresolved entries.
 */
export function matchPlaylistEntries(
  entries: readonly ParsedPlaylistEntry[],
  libraryTracks: readonly TrackListItem[],
): {
  matchedTrackIds: string[];
  unmatched: ParsedPlaylistEntry[];
} {
  const byMbid = new Map<string, TrackListItem>();
  const byIsrc = new Map<string, TrackListItem>();
  const byArtistTitle = new Map<string, TrackListItem>();
  const byTitle = new Map<string, TrackListItem>();

  for (const track of libraryTracks) {
    if (track.musicbrainzRecordingId) {
      byMbid.set(track.musicbrainzRecordingId.toLowerCase(), track);
    }
    if (track.isrc) {
      byIsrc.set(track.isrc.toLowerCase(), track);
    }
    const nt = norm(track.title);
    if (nt) {
      if (!byTitle.has(nt)) byTitle.set(nt, track);
      for (const a of track.artists) {
        const key = `${norm(a)}::${nt}`;
        if (!byArtistTitle.has(key)) byArtistTitle.set(key, track);
      }
    }
  }

  const matchedTrackIds: string[] = [];
  const unmatched: ParsedPlaylistEntry[] = [];

  for (const entry of entries) {
    let hit: TrackListItem | undefined;
    if (entry.musicbrainzRecordingId) {
      hit = byMbid.get(entry.musicbrainzRecordingId.toLowerCase());
    }
    if (!hit && entry.isrc) {
      hit = byIsrc.get(entry.isrc.toLowerCase());
    }
    if (!hit && entry.artist) {
      hit = byArtistTitle.get(`${norm(entry.artist)}::${norm(entry.title)}`);
    }
    if (!hit) {
      hit = byTitle.get(norm(entry.title));
    }

    if (hit) {
      matchedTrackIds.push(hit.id);
    } else {
      unmatched.push(entry);
    }
  }

  return { matchedTrackIds, unmatched };
}
