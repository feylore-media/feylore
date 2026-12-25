import { useEffect, useState } from "react";
import { Link } from "react-router";
import { useTranslation } from "react-i18next";
import type { MovieCollectionPublic, MovieListItem } from "@shared/movies";
import type { PlannedItemPublic } from "@shared/video-domain";
import type { ShelfPublic, ShelfDetail } from "@shared/shelves";
import { fetchMovies } from "../../../hooks/movies/useMoviesQuery";
import { MovieCard } from "../../../components/movies/MovieCard";
import { MovieGridSkeleton } from "../../../components/movies/MovieGrid";
import { ShelfRow } from "../../../components/home/ShelfRow";
import { ShelfPreviewCard } from "../../../components/books/ShelfPreviewCard";
import { Button } from "../../../components/primitives";
import { movieCollectionPath } from "../../../routes/paths";
import { api } from "../../api";
import styles from "../../../components/movies/movies.module.css";

interface ShelfPreviewData {
  shelf: ShelfPublic;
  covers: (string | null)[];
  itemCount: number;
}

export function MoviesHomePage() {
  const { t } = useTranslation(["movies", "shelves"]);

  const [continueMovies, setContinueMovies] = useState<MovieListItem[]>([]);
  const [recentMovies, setRecentMovies] = useState<MovieListItem[]>([]);
  const [favoriteMovies, setFavoriteMovies] = useState<MovieListItem[]>([]);
  const [watchlistMovies, setWatchlistMovies] = useState<MovieListItem[]>([]);
  const [collections, setCollections] = useState<MovieCollectionPublic[]>([]);
  const [shelfPreviews, setShelfPreviews] = useState<ShelfPreviewData[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let active = true;
    void Promise.all([
      fetchMovies({ view: "continue", limit: 12 }).catch(() => []),
      fetchMovies({ view: "recent", limit: 12 }).catch(() => []),
      fetchMovies({ favorite: true, limit: 12 }).catch(() => []),
      api<{ data: PlannedItemPublic[] }>("/planned?intent=planned&subjectType=movie")
        .then((r) => r.data ?? [])
        .catch(() => []),
      api<{ data: MovieCollectionPublic[] }>("/movies/collections")
        .then((r) => r.data ?? [])
        .catch(() => []),
      api<{ data: ShelfPublic[] }>("/shelves?scope=movies")
        .then(async (r) => {
          const top = (r.data ?? []).slice(0, 6);
          return Promise.all(
            top.map(async (shelf) => {
              try {
                const detail = await api<{ data: ShelfDetail }>(
                  `/shelves/${shelf.id}`,
                );
                const movies = detail.data.items
                  .map((i) => i.work)
                  .filter(
                    (w): w is MovieListItem => w != null && "directors" in w,
                  );
                return {
                  shelf,
                  covers: movies.slice(0, 4).map((m) => m.coverFileId),
                  itemCount: detail.data.items.length,
                };
              } catch {
                return { shelf, covers: [], itemCount: 0 };
              }
            }),
          );
        })
        .catch(() => []),
    ])
      .then(([cont, recent, favs, planned, cols, shelves]) => {
        if (!active) return;
        setContinueMovies(cont);
        setRecentMovies(recent);
        setFavoriteMovies(favs);
        setCollections(cols.slice(0, 8));
        setShelfPreviews(shelves);
        const plannedIds = new Set(planned.map((p) => p.subjectId));
        const allKnown = [...recent, ...favs, ...cont];
        const uniqueWatchlist = Array.from(
          new Map(
            allKnown
              .filter((m) => plannedIds.has(m.id))
              .map((m) => [m.id, m]),
          ).values(),
        );
        setWatchlistMovies(uniqueWatchlist);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  if (loading) {
    return (
      <div className={styles.homePage}>
        <MovieGridSkeleton count={6} />
      </div>
    );
  }

  const isEmpty =
    continueMovies.length === 0 &&
    watchlistMovies.length === 0 &&
    recentMovies.length === 0 &&
    favoriteMovies.length === 0 &&
    collections.length === 0;

  return (
    <div className={styles.homePage}>
      {continueMovies.length > 0 && (
        <ShelfRow
          title={t("homeContinue")}
          seeAllHref="/movies/continue"
          seeAllLabel={t("seeAll")}
        >
          {continueMovies.map((movie) => (
            <MovieCard key={movie.id} movie={movie} />
          ))}
        </ShelfRow>
      )}

      {watchlistMovies.length > 0 && (
        <ShelfRow
          title="From Your Watchlist"
          seeAllHref="/movies/browse"
          seeAllLabel={t("seeAll")}
        >
          {watchlistMovies.map((movie) => (
            <MovieCard key={movie.id} movie={movie} />
          ))}
        </ShelfRow>
      )}

      {recentMovies.length > 0 && (
        <ShelfRow
          title={t("homeRecent")}
          seeAllHref="/movies/recent"
          seeAllLabel={t("seeAll")}
        >
          {recentMovies.map((movie) => (
            <MovieCard key={movie.id} movie={movie} />
          ))}
        </ShelfRow>
      )}

      {collections.length > 0 && (
        <ShelfRow
          title={t("collections")}
          seeAllHref="/movies/collections"
          seeAllLabel={t("seeAll")}
        >
          {collections.map((col) => (
            <Link
              key={col.id}
              to={movieCollectionPath(col.slug)}
              className={styles.card}
            >
              <div className={styles.coverWrap}>
                {col.coverFileId ? (
                  <img
                    src={`/api/v1/files/${col.coverFileId}/content`}
                    alt={col.title}
                    className={styles.coverImg}
                  />
                ) : (
                  <div className={styles.coverPlaceholder}>
                    {col.title.slice(0, 1).toUpperCase()}
                  </div>
                )}
              </div>
              <div className={styles.cardTitle}>{col.title}</div>
              <div className={styles.cardMeta}>Collection</div>
            </Link>
          ))}
        </ShelfRow>
      )}

      {favoriteMovies.length > 0 && (
        <ShelfRow
          title={t("favorites")}
          seeAllHref="/movies/favorites"
          seeAllLabel={t("seeAll")}
        >
          {favoriteMovies.map((movie) => (
            <MovieCard key={movie.id} movie={movie} />
          ))}
        </ShelfRow>
      )}

      {shelfPreviews.length > 0 && (
        <ShelfRow title={t("shelves", { ns: "shelves" })} seeAllHref="/shelves">
          {shelfPreviews.map((preview) => (
            <ShelfPreviewCard
              key={preview.shelf.id}
              shelf={preview.shelf}
              coverFileIds={preview.covers}
              itemCount={preview.itemCount}
            />
          ))}
        </ShelfRow>
      )}

      {isEmpty && (
        <section className={styles.homeOverview}>
          <p className={styles.homeOverviewText}>{t("homeOverview")}</p>
          <div className={styles.emptyInlineActions}>
            <Link to="/movies/browse">
              <Button type="button" variant="primary">
                {t("browseMovies")}
              </Button>
            </Link>
          </div>
        </section>
      )}
    </div>
  );
}
