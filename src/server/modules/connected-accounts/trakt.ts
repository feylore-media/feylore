import { ilike } from "drizzle-orm";
import type { Database } from "../../db/client.js";
import * as schema from "../../db/schema.js";
import { outboundFetchJson } from "../metadata/outbound-fetch.js";
import type { ConnectedAccountsService } from "./service.js";
import type { MoviesService } from "../movies/service.js";
import type { UserStateService } from "../user-state/service.js";
import type { VideoDomainService } from "../video/domain-service.js";
import { ForbiddenError } from "../../../shared/errors.js";

const TRAKT_API_BASE = "https://api.trakt.tv";

interface TraktWatchedMovie {
  last_watched_at?: string;
  movie: {
    title: string;
    year?: number;
    ids?: { trakt?: number; imdb?: string; tmdb?: number };
  };
}

interface TraktWatchlistItem {
  listed_at?: string;
  movie?: {
    title: string;
    year?: number;
    ids?: { trakt?: number; imdb?: string; tmdb?: number };
  };
}

interface TraktRatedMovie {
  rated_at?: string;
  rating: number; // 1-10 on Trakt
  movie: {
    title: string;
    year?: number;
    ids?: { trakt?: number; imdb?: string; tmdb?: number };
  };
}

/**
 * Trakt personal sync adapter.
 * Strictly uses the individual user's personal Connected Account credentials.
 * Never reads or falls back to instance metadata_providers credentials.
 */
export async function syncTraktPersonalAccount(deps: {
  db: Database;
  connectedAccounts: ConnectedAccountsService;
  movies: MoviesService;
  userState: UserStateService;
  videoDomain: VideoDomainService;
  userId: string;
  traktClientId?: string;
}): Promise<{
  importedWatches: number;
  importedRatings: number;
  importedWatchlist: number;
}> {
  const operational = await deps.connectedAccounts.getOperationalAccount(
    deps.userId,
    "trakt",
  );
  if (!operational) {
    throw new ForbiddenError(
      "Trakt personal connection is not active or is disabled by instance policy",
    );
  }

  const headers: Record<string, string> = {
    Accept: "application/json",
    "Content-Type": "application/json",
    "trakt-api-version": "2",
    Authorization: `Bearer ${operational.credentials.accessToken}`,
    "User-Agent": "Feylore/1.0",
  };
  if (deps.traktClientId) {
    headers["trakt-api-key"] = deps.traktClientId;
  }

  const fetchOpts = { headers, timeoutMs: 15_000, maxBytes: 4 * 1024 * 1024 };
  let importedWatches = 0;
  let importedRatings = 0;
  let importedWatchlist = 0;

  const findOrCreateMovie = async (title: string, year?: number) => {
    const existing = await deps.db
      .select()
      .from(schema.movies)
      .where(ilike(schema.movies.title, title))
      .limit(10);
    const match = existing.find(
      (m) => !year || m.releaseDate?.startsWith(String(year)),
    );
    if (match) return match.id;
    return deps.movies.createMovie({
      title,
      releaseDate: year ? `${year}-01-01` : undefined,
    });
  };

  try {
    const prefs = operational.syncPreferences;

    if (prefs.history === "import_only" || prefs.history === "two_way") {
      const watched = await outboundFetchJson<TraktWatchedMovie[]>(
        `${TRAKT_API_BASE}/sync/watched/movies`,
        fetchOpts,
      );
      for (const item of watched ?? []) {
        if (!item.movie?.title) continue;
        const movieId = await findOrCreateMovie(
          item.movie.title,
          item.movie.year,
        );
        const existingWatches = await deps.videoDomain.listWatchOccurrences(
          deps.userId,
          "movie",
          movieId,
        );
        // Prevent duplicate sync imports
        if (existingWatches.length === 0) {
          await deps.videoDomain.logWatchOccurrence(
            deps.userId,
            "movie",
            movieId,
            {
              watchedAt: item.last_watched_at,
              source: "sync",
              markCompleted: true,
            },
          );
          importedWatches++;
        }
      }
    }

    if (prefs.ratings === "import_only" || prefs.ratings === "two_way") {
      const ratings = await outboundFetchJson<TraktRatedMovie[]>(
        `${TRAKT_API_BASE}/sync/ratings/movies`,
        fetchOpts,
      );
      for (const item of ratings ?? []) {
        if (!item.movie?.title || !item.rating) continue;
        const movieId = await findOrCreateMovie(
          item.movie.title,
          item.movie.year,
        );
        // Preserve exact Trakt 1-10 rating with provenance and never overwrite more precise local Feylore ratings
        await deps.userState.setRating(
          deps.userId,
          "movie",
          movieId,
          item.rating / 2,
          {
            sourceScale: "10_point",
            sourceValue: item.rating,
            externalProvenance: {
              provider: "trakt",
              originalValue: item.rating,
              originalScale: "10_point",
              syncedAt: new Date().toISOString(),
            },
            preserveMorePreciseLocal: true,
          },
        );
        importedRatings++;
      }
    }

    if (prefs.watchlist === "import_only" || prefs.watchlist === "two_way") {
      const watchlist = await outboundFetchJson<TraktWatchlistItem[]>(
        `${TRAKT_API_BASE}/sync/watchlist/movies`,
        fetchOpts,
      );
      for (const item of watchlist ?? []) {
        if (!item.movie?.title) continue;
        const movieId = await findOrCreateMovie(
          item.movie.title,
          item.movie.year,
        );
        await deps.videoDomain.upsertPlannedItem(
          deps.userId,
          "movie",
          movieId,
          { intent: "planned" },
        );
        importedWatchlist++;
      }
    }

    await deps.connectedAccounts.recordSyncOutcome(operational.id, {
      cursors: {
        ...operational.cursors,
        lastSyncIso: new Date().toISOString(),
      },
      error: null,
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Trakt sync failed";
    await deps.connectedAccounts.recordSyncOutcome(operational.id, {
      error: msg,
    });
    throw err;
  }

  return { importedWatches, importedRatings, importedWatchlist };
}
