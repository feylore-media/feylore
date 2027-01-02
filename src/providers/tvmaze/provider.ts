import {
  METADATA_PROVIDER_CONTRACT,
  type MetadataFetchContext,
  type MetadataProvider,
  type MetadataProviderResult,
} from "../../shared/metadata-contract/index.js";
import { outboundFetchJson } from "../../server/modules/metadata/outbound-fetch.js";
import { tvmazeDescriptor } from "./descriptor.js";

const TVMAZE_BASE = "https://api.tvmaze.com";
const FETCH_OPTS = {
  headers: { Accept: "application/json", "User-Agent": "Feylore/1.0" },
  timeoutMs: 12_000,
  maxBytes: 4 * 1024 * 1024,
};

interface TvmazeShowResponse {
  id: number;
  name: string;
  summary?: string | null;
  premiered?: string | null;
  status?: string | null;
  averageRuntime?: number | null;
  runtime?: number | null;
  genres?: string[];
  schedule?: { time?: string; days?: string[] };
  rating?: { average?: number | null };
  network?: { name?: string } | null;
  webChannel?: { name?: string } | null;
  image?: { original?: string; medium?: string } | null;
  externals?: {
    imdb?: string | null;
    thetvdb?: number | null;
    tvrage?: number | null;
  };
  _embedded?: {
    cast?: Array<{
      person?: { name?: string };
      character?: { name?: string };
    }>;
    episodes?: Array<{
      id: number;
      season: number;
      number: number | null;
      name: string;
      airdate?: string | null;
      runtime?: number | null;
      summary?: string | null;
    }>;
  };
}

function stripHtmlTags(html: string | null | undefined): string | undefined {
  if (!html) return undefined;
  const cleaned = html
    .replace(/<[^>]+>/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\s+/g, " ")
    .trim();
  return cleaned || undefined;
}

export function mapTvmazeShowToResult(
  show: TvmazeShowResponse,
): MetadataProviderResult {
  const network = show.network?.name ?? show.webChannel?.name ?? undefined;
  const runtimeMinutes = show.averageRuntime ?? show.runtime ?? undefined;
  const cast = (show._embedded?.cast ?? [])
    .slice(0, 20)
    .map((entry) => {
      const person = entry.person?.name;
      const char = entry.character?.name;
      if (!person) return null;
      return char ? `${person} (${char})` : person;
    })
    .filter((v): v is string => Boolean(v));

  const episodes = (show._embedded?.episodes ?? []).map((ep) => ({
    externalId: String(ep.id),
    seasonNumber: ep.season,
    episodeNumber: ep.number ?? 0,
    title: ep.name,
    airDate: ep.airdate || undefined,
    airTimestamp: (ep as { airstamp?: string }).airstamp || undefined,
    runtimeSeconds: ep.runtime ? ep.runtime * 60 : undefined,
    description: stripHtmlTags(ep.summary),
  }));

  return {
    externalId: String(show.id),
    payload: {
      title: show.name,
      coverUrl: show.image?.original ?? show.image?.medium ?? undefined,
      description: stripHtmlTags(show.summary),
      premiereDate: show.premiered || undefined,
      releaseDate: show.premiered || undefined,
      status: show.status?.toLowerCase().replace(/\s+/g, "_") || undefined,
      network,
      studio: network,
      airDayOfWeek: show.schedule?.days?.[0] || undefined,
      airTime: show.schedule?.time || undefined,
      runtimeMinutes,
      genres: show.genres ?? [],
      cast,
      rating:
        typeof show.rating?.average === "number" && show.rating.average > 0
          ? Math.round((show.rating.average / 2) * 10) / 10
          : undefined,
      externalIds: {
        tvmaze: String(show.id),
        ...(show.externals?.imdb ? { imdb: show.externals.imdb } : {}),
        ...(show.externals?.thetvdb
          ? { tvdb: String(show.externals.thetvdb) }
          : {}),
      },
      ...(episodes.length > 0 ? { episodes } : {}),
    },
  };
}

export const tvmazeProvider: MetadataProvider = {
  key: tvmazeDescriptor.id,
  contractVersion: METADATA_PROVIDER_CONTRACT,
  infrastructure: {
    concurrency: 2,
    minIntervalMs: 500,
    requestsPerWindow: 20,
    dailyBudget: 5000,
  },
  plugin: {
    version: "1.0.0",
    upstreamId: "tvmaze",
    lookupMethods: ["search", "identifier"],
  },
  descriptor: tvmazeDescriptor,

  async fetch(
    context: MetadataFetchContext,
  ): Promise<MetadataProviderResult | null> {
    const hints = context.hints ?? {};
    const subjectType =
      typeof hints.subjectType === "string" ? hints.subjectType : "show";
    if (subjectType === "movie") return null;

    const tvmazeId =
      typeof hints.tvmazeId === "string" || typeof hints.tvmazeId === "number"
        ? String(hints.tvmazeId).trim()
        : undefined;
    const imdbId =
      typeof hints.imdbId === "string" ? hints.imdbId.trim() : undefined;
    const tvdbId =
      typeof hints.tvdbId === "string" || typeof hints.tvdbId === "number"
        ? String(hints.tvdbId).trim()
        : undefined;
    const title = typeof hints.title === "string" ? hints.title.trim() : "";

    let show: TvmazeShowResponse | null = null;
    if (tvmazeId && /^\d+$/.test(tvmazeId)) {
      show = await outboundFetchJson<TvmazeShowResponse>(
        `${TVMAZE_BASE}/shows/${encodeURIComponent(tvmazeId)}?embed[]=cast&embed[]=episodes`,
        FETCH_OPTS,
      );
    } else if (imdbId) {
      const lookup = await outboundFetchJson<TvmazeShowResponse>(
        `${TVMAZE_BASE}/lookup/shows?imdb=${encodeURIComponent(imdbId)}`,
        FETCH_OPTS,
      );
      if (lookup?.id) {
        show = await outboundFetchJson<TvmazeShowResponse>(
          `${TVMAZE_BASE}/shows/${lookup.id}?embed[]=cast&embed[]=episodes`,
          FETCH_OPTS,
        );
      }
    } else if (tvdbId) {
      const lookup = await outboundFetchJson<TvmazeShowResponse>(
        `${TVMAZE_BASE}/lookup/shows?thetvdb=${encodeURIComponent(tvdbId)}`,
        FETCH_OPTS,
      );
      if (lookup?.id) {
        show = await outboundFetchJson<TvmazeShowResponse>(
          `${TVMAZE_BASE}/shows/${lookup.id}?embed[]=cast&embed[]=episodes`,
          FETCH_OPTS,
        );
      }
    } else if (title) {
      show = await outboundFetchJson<TvmazeShowResponse>(
        `${TVMAZE_BASE}/singlesearch/shows?q=${encodeURIComponent(title)}&embed[]=cast&embed[]=episodes`,
        FETCH_OPTS,
      );
    }

    if (!show?.id) return null;
    return mapTvmazeShowToResult(show);
  },

  async testConnection() {
    await outboundFetchJson(
      `${TVMAZE_BASE}/singlesearch/shows?q=firefly`,
      FETCH_OPTS,
    );
    return { ok: true, message: "Connected to TVmaze" };
  },
};
