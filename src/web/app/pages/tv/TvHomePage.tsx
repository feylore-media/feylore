import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router";
import { useTranslation } from "react-i18next";
import type { TvShowListItem } from "@shared/tv";
import type { PlannedItemPublic } from "@shared/video-domain";
import { api } from "../../api";
import { fetchTvShows } from "../../../hooks/tv/useTvShows";
import { ShowCard } from "../../../components/tv/ShowCard";
import { ShowGridSkeleton } from "../../../components/tv/ShowGrid";
import { ShelfRow } from "../../../components/home/ShelfRow";
import { ButtonLink } from "../../../components/primitives";
import { EmptyState } from "../../../components/states";
import { tvEpisodePath } from "../../../routes/paths";
import styles from "../../../components/tv/tv.module.css";

export function TvHomePage() {
  const { t } = useTranslation("tv");

  const [continueShows, setContinueShows] = useState<TvShowListItem[]>([]);
  const [recentShows, setRecentShows] = useState<TvShowListItem[]>([]);
  const [favoriteShows, setFavoriteShows] = useState<TvShowListItem[]>([]);
  const [watchlistIds, setWatchlistIds] = useState<Set<string>>(new Set());
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;
    Promise.all([
      fetchTvShows({ view: "continue", limit: 12 }).catch(() => []),
      fetchTvShows({ view: "recent", limit: 12 }).catch(() => []),
      fetchTvShows({ favorite: true, limit: 12 }).catch(() => []),
      api<{ data: PlannedItemPublic[] }>(
        "/planned?intent=planned&subjectType=show",
      )
        .then((r) => r.data ?? [])
        .catch(() => []),
    ])
      .then(([cont, recent, favs, planned]) => {
        if (cancelled) return;
        setContinueShows(cont);
        setRecentShows(recent);
        setFavoriteShows(favs);
        setWatchlistIds(new Set(planned.map((p) => p.subjectId)));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const watchlistShows = useMemo(() => {
    if (watchlistIds.size === 0) return [];
    const seen = new Set<string>();
    const combined = [...recentShows, ...continueShows, ...favoriteShows];
    return combined.filter((s) => {
      if (!watchlistIds.has(s.id) || seen.has(s.id)) return false;
      seen.add(s.id);
      return true;
    });
  }, [watchlistIds, recentShows, continueShows, favoriteShows]);

  if (loading) {
    return (
      <div className={styles.homePage}>
        <ShowGridSkeleton count={6} />
      </div>
    );
  }

  const hasAny =
    continueShows.length > 0 ||
    recentShows.length > 0 ||
    watchlistShows.length > 0 ||
    favoriteShows.length > 0;

  if (!hasAny) {
    return (
      <EmptyState
        title="Your Television library is empty"
        detail={t("homeOverview")}
        action={
          <ButtonLink to="/tv/browse" variant="primary">
            {t("browseShows")}
          </ButtonLink>
        }
      />
    );
  }

  return (
    <div className={styles.homePage}>
      {continueShows.length > 0 && (
        <ShelfRow
          title="Continue Watching & Up Next"
          seeAllHref="/tv/continue"
          seeAllLabel={t("seeAll")}
        >
          {continueShows.map((show) => {
            const ep = show.continueEpisode;
            const epHref = ep
              ? tvEpisodePath(show.slug, ep.seasonNumber, ep.episodeNumber)
              : `/tv/shows/${show.slug}`;
            const isResume =
              ep?.progress != null && ep.progress.positionSeconds > 0;
            return (
              <div key={show.id}>
                <ShowCard show={show} />
                {ep && (
                  <Link
                    to={epHref}
                    className={styles.cardMeta}
                    style={{
                      display: "block",
                      marginTop: "var(--space-1)",
                      textDecoration: "none",
                    }}
                  >
                    {isResume ? "Resume" : "Up Next"} · S
                    {String(ep.seasonNumber).padStart(2, "0")}E
                    {String(ep.episodeNumber).padStart(2, "0")}
                  </Link>
                )}
              </div>
            );
          })}
        </ShelfRow>
      )}

      {watchlistShows.length > 0 && (
        <ShelfRow
          title="From Your Watchlist"
          seeAllHref="/tv/browse"
          seeAllLabel={t("seeAll")}
        >
          {watchlistShows.map((show) => (
            <ShowCard key={show.id} show={show} />
          ))}
        </ShelfRow>
      )}

      {recentShows.length > 0 && (
        <ShelfRow
          title={t("homeRecent")}
          seeAllHref="/tv/recent"
          seeAllLabel={t("seeAll")}
        >
          {recentShows.map((show) => (
            <ShowCard key={show.id} show={show} />
          ))}
        </ShelfRow>
      )}

      {favoriteShows.length > 0 && (
        <ShelfRow
          title="Favorites"
          seeAllHref="/tv/browse?favorite=true"
          seeAllLabel={t("seeAll")}
        >
          {favoriteShows.map((show) => (
            <ShowCard key={show.id} show={show} />
          ))}
        </ShelfRow>
      )}
    </div>
  );
}
