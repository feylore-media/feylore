import {
  METADATA_PROVIDER_CONTRACT,
  type MetadataFetchContext,
  type MetadataProvider,
  type MetadataProviderResult,
} from "../../shared/metadata-contract/index.js";
import { outboundFetchJson } from "../../server/modules/metadata/outbound-fetch.js";
import { tmdbDescriptor } from "./descriptor.js";

const TMDB_API_BASE = "https://api.themoviedb.org/3";
const TMDB_IMAGE_BASE = "https://image.tmdb.org/t/p/original";

interface TmdbMovieResponse {
  id: number;
  title?: string;
  original_title?: string;
  original_language?: string;
  tagline?: string;
  overview?: string;
  release_date?: string;
  runtime?: number | null;
  status?: string;
  vote_average?: number;
  poster_path?: string | null;
  backdrop_path?: string | null;
  genres?: Array<{ id: number; name: string }>;
  production_companies?: Array<{ id: number; name: string }>;
  belongs_to_collection?: {
    id: number;
    name: string;
    poster_path?: string | null;
  } | null;
  external_ids?: { imdb_id?: string | null };
  credits?: {
    cast?: Array<{ name: string; character?: string; order?: number }>;
    crew?: Array<{ name: string; job?: string; department?: string }>;
  };
  release_dates?: {
    results?: Array<{
      iso_3166_1: string;
      release_dates: Array<{ certification?: string }>;
    }>;
  };
}

interface TmdbTvResponse {
  id: number;
  name?: string;
  original_name?: string;
  tagline?: string;
  overview?: string;
  first_air_date?: string;
  status?: string;
  episode_run_time?: number[];
  vote_average?: number;
  poster_path?: string | null;
  backdrop_path?: string | null;
  genres?: Array<{ id: number; name: string }>;
  networks?: Array<{ id: number; name: string }>;
  production_companies?: Array<{ id: number; name: string }>;
  created_by?: Array<{ id: number; name: string }>;
  external_ids?: { imdb_id?: string | null; tvdb_id?: number | null };
  content_ratings?: {
    results?: Array<{ iso_3166_1: string; rating?: string }>;
  };
  credits?: {
    cast?: Array<{ name: string; character?: string; order?: number }>;
    crew?: Array<{ name: string; job?: string }>;
  };
}

interface TmdbSearchResponse {
  results?: Array<{
    id: number;
    title?: string;
    name?: string;
    release_date?: string;
    first_air_date?: string;
  }>;
}

function buildTmdbRequest(
  pathname: string,
  params: Record<string, string>,
  apiKey: string,
): { url: string; headers: Record<string, string> } {
  const qs = new URLSearchParams(params);
  const headers: Record<string, string> = {
    Accept: "application/json",
    "User-Agent": "Feylore/1.0",
  };
  // v4 Read Access Tokens are JWTs (contain dots and are longer); v3 keys are 32-char hex
  if (apiKey.includes(".") || apiKey.length > 40) {
    headers.Authorization = `Bearer ${apiKey}`;
  } else {
    qs.set("api_key", apiKey);
  }
  return {
    url: `${TMDB_API_BASE}${pathname}?${qs.toString()}`,
    headers,
  };
}

const TMDB_RELEASE_TYPE: Record<number, string> = {
  1: "premiere",
  2: "theatrical_limited",
  3: "theatrical",
  4: "digital",
  5: "physical",
  6: "tv_broadcast",
};

function extractMovieReleaseEvents(
  movie: TmdbMovieResponse,
): Array<{ region: string; releaseType: string; date: string }> {
  const out: Array<{ region: string; releaseType: string; date: string }> = [];
  const seen = new Set<string>();
  for (const country of movie.release_dates?.results ?? []) {
    const region = (country.iso_3166_1 ?? "").toUpperCase();
    for (const rawRd of country.release_dates ?? []) {
      const rd = rawRd as {
        certification?: string;
        type?: number;
        release_date?: string;
      };
      const typeName = TMDB_RELEASE_TYPE[rd.type ?? 0] ?? "primary";
      const dateStr = rd.release_date?.slice(0, 10);
      if (!dateStr) continue;
      const key = `${region}:${typeName}:${dateStr}`;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({ region, releaseType: typeName, date: dateStr });
    }
  }
  return out;
}

function extractUsMovieCert(movie: TmdbMovieResponse): string | undefined {
  const us = movie.release_dates?.results?.find((r) => r.iso_3166_1 === "US");
  const cert = us?.release_dates?.find((d) =>
    d.certification?.trim(),
  )?.certification;
  return cert?.trim() || undefined;
}

function extractUsTvRating(show: TmdbTvResponse): string | undefined {
  const us = show.content_ratings?.results?.find((r) => r.iso_3166_1 === "US");
  return us?.rating?.trim() || undefined;
}

export function mapTmdbMovieToResult(
  movie: TmdbMovieResponse,
): MetadataProviderResult {
  const directors = (movie.credits?.crew ?? [])
    .filter((c) => c.job === "Director")
    .map((c) => c.name);
  const cast = (movie.credits?.cast ?? [])
    .slice(0, 20)
    .map((c) => (c.character ? `${c.name} (${c.character})` : c.name));
  const payload: Record<string, unknown> = {
    title: movie.title,
    originalTitle: movie.original_title,
    originalLanguage: movie.original_language,
    tagline: movie.tagline || undefined,
    description: movie.overview || undefined,
    releaseDate: movie.release_date || undefined,
    runtime: movie.runtime ? movie.runtime * 60 : undefined,
    runtimeSeconds: movie.runtime ? movie.runtime * 60 : undefined,
    status: movie.status?.toLowerCase() || undefined,
    genres: movie.genres?.map((g) => g.name) ?? [],
    director: directors.length > 0 ? directors.join(", ") : undefined,
    directors,
    cast,
    studio: movie.production_companies?.[0]?.name,
    contentRating: extractUsMovieCert(movie),
    releaseEvents: extractMovieReleaseEvents(movie),
    rating:
      typeof movie.vote_average === "number" && movie.vote_average > 0
        ? Math.round((movie.vote_average / 2) * 10) / 10
        : undefined,
    collection: movie.belongs_to_collection?.name,
    backdropUrl: movie.backdrop_path
      ? `${TMDB_IMAGE_BASE}${movie.backdrop_path}`
      : undefined,
    coverUrl: movie.poster_path
      ? `${TMDB_IMAGE_BASE}${movie.poster_path}`
      : undefined,
    externalIds: {
      tmdb: String(movie.id),
      ...(movie.external_ids?.imdb_id
        ? { imdb: movie.external_ids.imdb_id }
        : {}),
    },
  };

  return {
    externalId: String(movie.id),
    payload,
  };
}

export function mapTmdbTvToResult(
  show: TmdbTvResponse,
): MetadataProviderResult {
  const creators = (show.created_by ?? []).map((c) => c.name);
  const cast = (show.credits?.cast ?? [])
    .slice(0, 20)
    .map((c) => (c.character ? `${c.name} (${c.character})` : c.name));
  const runtimeMinutes = show.episode_run_time?.[0];
  const payload: Record<string, unknown> = {
    title: show.name,
    description: show.overview || undefined,
    premiereDate: show.first_air_date || undefined,
    releaseDate: show.first_air_date || undefined,
    status: show.status?.toLowerCase().replace(/\s+/g, "_") || undefined,
    network: show.networks?.[0]?.name,
    studio: show.production_companies?.[0]?.name ?? show.networks?.[0]?.name,
    runtimeMinutes,
    genres: show.genres?.map((g) => g.name) ?? [],
    director: creators.length > 0 ? creators.join(", ") : undefined,
    creators,
    cast,
    contentRating: extractUsTvRating(show),
    rating:
      typeof show.vote_average === "number" && show.vote_average > 0
        ? Math.round((show.vote_average / 2) * 10) / 10
        : undefined,
    backdropUrl: show.backdrop_path
      ? `${TMDB_IMAGE_BASE}${show.backdrop_path}`
      : undefined,
    coverUrl: show.poster_path
      ? `${TMDB_IMAGE_BASE}${show.poster_path}`
      : undefined,
    externalIds: {
      tmdb: String(show.id),
      ...(show.external_ids?.imdb_id
        ? { imdb: show.external_ids.imdb_id }
        : {}),
      ...(show.external_ids?.tvdb_id
        ? { tvdb: String(show.external_ids.tvdb_id) }
        : {}),
    },
  };

  return {
    externalId: String(show.id),
    payload,
  };
}

export const tmdbProvider: MetadataProvider = {
  key: tmdbDescriptor.id,
  contractVersion: METADATA_PROVIDER_CONTRACT,
  infrastructure: {
    concurrency: 4,
    minIntervalMs: 100,
    requestsPerWindow: 40,
    dailyBudget: 10000,
  },
  plugin: {
    version: "1.0.0",
    upstreamId: "tmdb",
    lookupMethods: ["search", "identifier"],
  },
  descriptor: tmdbDescriptor,

  async fetch(
    context: MetadataFetchContext,
    config?: Record<string, unknown>,
  ): Promise<MetadataProviderResult | null> {
    const apiKey =
      typeof config?.apiKey === "string" ? config.apiKey.trim() : "";
    if (!apiKey) return null;

    const language =
      typeof config?.language === "string" && config.language.trim()
        ? config.language.trim()
        : "en-US";
    const hints = context.hints ?? {};
    const subjectType =
      typeof hints.subjectType === "string" ? hints.subjectType : "movie";
    const isTv = subjectType === "show" || subjectType === "tv_episode";
    const tmdbId =
      typeof hints.tmdbId === "string" || typeof hints.tmdbId === "number"
        ? String(hints.tmdbId).trim()
        : typeof hints.externalId === "string" && /^\d+$/.test(hints.externalId)
          ? hints.externalId
          : undefined;
    const title = typeof hints.title === "string" ? hints.title.trim() : "";
    const year =
      typeof hints.year === "string" || typeof hints.year === "number"
        ? String(hints.year).slice(0, 4)
        : undefined;

    let resolvedId = tmdbId;
    if (!resolvedId && title) {
      const searchParams: Record<string, string> = {
        query: title,
        language,
        include_adult: "false",
      };
      if (year && /^\d{4}$/.test(year)) {
        searchParams[isTv ? "first_air_date_year" : "year"] = year;
      }
      const req = buildTmdbRequest(
        isTv ? "/search/tv" : "/search/movie",
        searchParams,
        apiKey,
      );
      const search = await outboundFetchJson<TmdbSearchResponse>(req.url, {
        headers: req.headers,
        timeoutMs: 12_000,
        maxBytes: 2 * 1024 * 1024,
      });
      const first = search.results?.[0];
      if (!first) return null;
      resolvedId = String(first.id);
    }

    if (!resolvedId) return null;

    if (isTv) {
      const req = buildTmdbRequest(
        `/tv/${encodeURIComponent(resolvedId)}`,
        {
          language,
          append_to_response: "credits,external_ids,content_ratings",
        },
        apiKey,
      );
      const show = await outboundFetchJson<TmdbTvResponse>(req.url, {
        headers: req.headers,
        timeoutMs: 12_000,
        maxBytes: 4 * 1024 * 1024,
      });
      return mapTmdbTvToResult(show);
    }

    const req = buildTmdbRequest(
      `/movie/${encodeURIComponent(resolvedId)}`,
      {
        language,
        append_to_response: "credits,external_ids,release_dates",
      },
      apiKey,
    );
    const movie = await outboundFetchJson<TmdbMovieResponse>(req.url, {
      headers: req.headers,
      timeoutMs: 12_000,
      maxBytes: 4 * 1024 * 1024,
    });
    return mapTmdbMovieToResult(movie);
  },

  async testConnection(config) {
    const apiKey =
      typeof config?.apiKey === "string" ? config.apiKey.trim() : "";
    if (!apiKey) {
      return {
        ok: false,
        message: "TMDB API key or Read Access Token is required",
      };
    }
    const req = buildTmdbRequest("/configuration", {}, apiKey);
    await outboundFetchJson(req.url, {
      headers: req.headers,
      timeoutMs: 10_000,
      maxBytes: 512 * 1024,
    });
    return { ok: true, message: "Connected to TMDB" };
  },
};
