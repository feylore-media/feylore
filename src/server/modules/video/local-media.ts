import fs from "node:fs/promises";
import path from "node:path";

const MAX_NFO_BYTES = 512 * 1024;
const IMAGE_EXTENSIONS = new Set([".jpg", ".jpeg", ".png", ".webp"]);
const SUBTITLE_EXTENSIONS = new Set([".srt", ".vtt", ".ass", ".ssa", ".sub"]);

export interface ParsedNfoActor {
  name: string;
  role?: string;
}

export interface ParsedMovieNfo {
  kind: "movie";
  title?: string;
  originalTitle?: string;
  tagline?: string;
  description?: string;
  year?: number;
  releaseDate?: string;
  runtimeSeconds?: number;
  contentRating?: string;
  studio?: string;
  collection?: string;
  genres: string[];
  directors: string[];
  actors: ParsedNfoActor[];
  externalIds: Record<string, string>;
}

export interface ParsedTvShowNfo {
  kind: "tvshow";
  title?: string;
  description?: string;
  premiereDate?: string;
  status?: string;
  studio?: string;
  contentRating?: string;
  genres: string[];
  actors: ParsedNfoActor[];
  externalIds: Record<string, string>;
}

export interface ParsedEpisodeNfo {
  kind: "episode";
  title?: string;
  showTitle?: string;
  seasonNumber?: number;
  episodeNumber?: number;
  description?: string;
  airDate?: string;
  runtimeSeconds?: number;
  externalIds: Record<string, string>;
}

export type ParsedVideoNfo =
  ParsedMovieNfo | ParsedTvShowNfo | ParsedEpisodeNfo;

export interface LocalSubtitleSidecar {
  filename: string;
  fullPath: string;
  format: string;
  language: string | null;
  forced: boolean;
  sdh: boolean;
}

export interface LocalVideoSidecars {
  nfoPath: string | null;
  posterPath: string | null;
  backdropPath: string | null;
  thumbPath: string | null;
  subtitles: LocalSubtitleSidecar[];
}

function decodeXmlEntities(raw: string): string {
  return raw
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_m, n) => {
      const code = Number(n);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff
        ? String.fromCodePoint(code)
        : "";
    })
    .trim();
}

function extractFirstTag(xml: string, tag: string): string | undefined {
  const re = new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)</${tag}>`, "i");
  const match = re.exec(xml);
  if (!match) return undefined;
  const decoded = decodeXmlEntities(match[1] ?? "");
  return decoded || undefined;
}

function extractAllTags(xml: string, tag: string): string[] {
  const re = new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)</${tag}>`, "gi");
  const out: string[] = [];
  for (const m of xml.matchAll(re)) {
    const val = decodeXmlEntities(m[1] ?? "");
    if (val) out.push(val);
  }
  return out;
}

function extractUniqueIds(xml: string): Record<string, string> {
  const ids: Record<string, string> = {};
  const re =
    /<uniqueid\s+[^>]*type=["']([^"']+)["'][^>]*>([\s\S]*?)<\/uniqueid>/gi;
  for (const m of xml.matchAll(re)) {
    const key = (m[1] ?? "").trim().toLowerCase();
    const val = decodeXmlEntities(m[2] ?? "");
    if (key && val) ids[key] = val;
  }
  const legacyImdb =
    extractFirstTag(xml, "imdbid") ?? extractFirstTag(xml, "id");
  if (legacyImdb && /^tt\d+$/i.test(legacyImdb) && !ids.imdb) {
    ids.imdb = legacyImdb;
  }
  const tmdb = extractFirstTag(xml, "tmdbid");
  if (tmdb && !ids.tmdb) ids.tmdb = tmdb;
  const tvdb = extractFirstTag(xml, "tvdbid");
  if (tvdb && !ids.tvdb) ids.tvdb = tvdb;
  return ids;
}

function extractActors(xml: string): ParsedNfoActor[] {
  const actors: ParsedNfoActor[] = [];
  const re = /<actor(?:\s[^>]*)?>([\s\S]*?)<\/actor>/gi;
  for (const m of xml.matchAll(re)) {
    const block = m[1] ?? "";
    const name = extractFirstTag(block, "name");
    if (!name) continue;
    const role = extractFirstTag(block, "role");
    actors.push(role ? { name, role } : { name });
  }
  return actors;
}

function parseRuntimeMinutesToSeconds(
  raw: string | undefined,
): number | undefined {
  if (!raw) return undefined;
  const match = /(\d+)/.exec(raw);
  if (!match) return undefined;
  const mins = Number(match[1]);
  return Number.isFinite(mins) && mins > 0 ? mins * 60 : undefined;
}

/**
 * XXE-safe NFO XML parser supporting Kodi / standard movie.nfo, tvshow.nfo, and episode .nfo.
 */
export function parseVideoNfoXml(xml: string): ParsedVideoNfo | null {
  if (!xml || xml.length > MAX_NFO_BYTES) return null;

  if (/<episodedetails\b/i.test(xml)) {
    const seasonRaw = extractFirstTag(xml, "season");
    const epRaw = extractFirstTag(xml, "episode");
    return {
      kind: "episode",
      title: extractFirstTag(xml, "title"),
      showTitle: extractFirstTag(xml, "showtitle"),
      seasonNumber:
        seasonRaw !== undefined && /^\d+$/.test(seasonRaw)
          ? Number(seasonRaw)
          : undefined,
      episodeNumber:
        epRaw !== undefined && /^\d+$/.test(epRaw) ? Number(epRaw) : undefined,
      description: extractFirstTag(xml, "plot"),
      airDate: extractFirstTag(xml, "aired"),
      runtimeSeconds: parseRuntimeMinutesToSeconds(
        extractFirstTag(xml, "runtime"),
      ),
      externalIds: extractUniqueIds(xml),
    };
  }

  if (/<tvshow\b/i.test(xml)) {
    return {
      kind: "tvshow",
      title: extractFirstTag(xml, "title"),
      description: extractFirstTag(xml, "plot"),
      premiereDate: extractFirstTag(xml, "premiered"),
      status: extractFirstTag(xml, "status")?.toLowerCase(),
      studio: extractFirstTag(xml, "studio"),
      contentRating: extractFirstTag(xml, "mpaa"),
      genres: extractAllTags(xml, "genre"),
      actors: extractActors(xml),
      externalIds: extractUniqueIds(xml),
    };
  }

  if (/<movie\b/i.test(xml)) {
    const setBlock = /<set(?:\s[^>]*)?>([\s\S]*?)<\/set>/i.exec(xml)?.[1];
    const collection = setBlock
      ? (extractFirstTag(setBlock, "name") ?? decodeXmlEntities(setBlock))
      : undefined;
    const yearRaw = extractFirstTag(xml, "year");
    return {
      kind: "movie",
      title: extractFirstTag(xml, "title"),
      originalTitle: extractFirstTag(xml, "originaltitle"),
      tagline: extractFirstTag(xml, "tagline"),
      description:
        extractFirstTag(xml, "plot") ?? extractFirstTag(xml, "outline"),
      year: yearRaw && /^\d{4}$/.test(yearRaw) ? Number(yearRaw) : undefined,
      releaseDate: extractFirstTag(xml, "premiered"),
      runtimeSeconds: parseRuntimeMinutesToSeconds(
        extractFirstTag(xml, "runtime"),
      ),
      contentRating: extractFirstTag(xml, "mpaa"),
      studio: extractFirstTag(xml, "studio"),
      collection: collection || undefined,
      genres: extractAllTags(xml, "genre"),
      directors: extractAllTags(xml, "director"),
      actors: extractActors(xml),
      externalIds: extractUniqueIds(xml),
    };
  }

  return null;
}

export async function readAndParseNfoFile(
  fullPath: string,
): Promise<ParsedVideoNfo | null> {
  const stat = await fs.stat(fullPath);
  if (!stat.isFile() || stat.size > MAX_NFO_BYTES) return null;
  const text = await fs.readFile(fullPath, "utf8");
  return parseVideoNfoXml(text);
}

/**
 * Parse subtitle sidecar filename conventions such as:
 * - Movie.en.srt -> language="en", forced=false, sdh=false
 * - Movie.en.forced.srt -> language="en", forced=true
 * - Movie.eng.sdh.vtt -> language="eng", sdh=true
 */
export function parseSubtitleSidecarName(
  videoBase: string,
  candidateFilename: string,
): Omit<LocalSubtitleSidecar, "fullPath"> | null {
  const ext = path.extname(candidateFilename).toLowerCase();
  if (!SUBTITLE_EXTENSIONS.has(ext)) return null;

  const stem = candidateFilename.slice(0, -ext.length);
  const baseLower = videoBase.toLowerCase();
  const stemLower = stem.toLowerCase();
  if (stemLower !== baseLower && !stemLower.startsWith(`${baseLower}.`)) {
    return null;
  }

  const suffix = stem.slice(videoBase.length);
  const tokens = suffix
    .split(".")
    .map((t) => t.trim().toLowerCase())
    .filter(Boolean);

  let forced = false;
  let sdh = false;
  let language: string | null = null;

  for (const token of tokens) {
    if (token === "forced" || token === "foreign") {
      forced = true;
    } else if (token === "sdh" || token === "hi" || token === "cc") {
      sdh = true;
    } else if (/^[a-z]{2,3}(?:-[a-z]{2,4})?$/.test(token) && !language) {
      language = token;
    }
  }

  return {
    filename: candidateFilename,
    format: ext.slice(1),
    language,
    forced,
    sdh,
  };
}

/**
 * Discover local NFO, artwork (poster/fanart/backdrop/thumb), and external subtitle sidecars
 * sitting alongside a video file using established Kodi/Plex/Emby folder conventions.
 */
export async function discoverLocalVideoSidecars(
  videoDir: string,
  videoFilename: string,
): Promise<LocalVideoSidecars> {
  const videoExt = path.extname(videoFilename);
  const videoBase = videoFilename.slice(0, -videoExt.length);
  const videoBaseLower = videoBase.toLowerCase();

  const entries = await fs
    .readdir(videoDir, { withFileTypes: true })
    .catch(() => []);
  const files = entries.filter((e) => e.isFile()).map((e) => e.name);

  let nfoPath: string | null = null;
  let posterPath: string | null = null;
  let backdropPath: string | null = null;
  let thumbPath: string | null = null;
  const subtitles: LocalSubtitleSidecar[] = [];

  for (const name of files) {
    const lower = name.toLowerCase();
    const ext = path.extname(lower);
    const stem = lower.slice(0, -ext.length);
    const full = path.join(videoDir, name);

    if (ext === ".nfo") {
      if (stem === videoBaseLower) {
        nfoPath = full;
      } else if (
        !nfoPath &&
        (lower === "movie.nfo" || lower === "tvshow.nfo")
      ) {
        nfoPath = full;
      }
      continue;
    }

    if (IMAGE_EXTENSIONS.has(ext)) {
      if (
        stem === `${videoBaseLower}-poster` ||
        stem === "poster" ||
        stem === "folder" ||
        stem === "cover"
      ) {
        posterPath ??= full;
      } else if (
        stem === `${videoBaseLower}-fanart` ||
        stem === `${videoBaseLower}-backdrop` ||
        stem === "fanart" ||
        stem === "backdrop"
      ) {
        backdropPath ??= full;
      } else if (stem === `${videoBaseLower}-thumb` || stem === "thumb") {
        thumbPath ??= full;
      }
      continue;
    }

    const sub = parseSubtitleSidecarName(videoBase, name);
    if (sub) {
      subtitles.push({ ...sub, fullPath: full });
    }
  }

  return { nfoPath, posterPath, backdropPath, thumbPath, subtitles };
}
