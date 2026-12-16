import { useAuth } from "../../auth-context";
import { PERMISSIONS } from "@shared/permissions";
import { PodcastDownloads } from "./PodcastDownloads";
import { ItemTags } from "../ItemTags";
import { useEffect, useState } from "react";
import { Link } from "react-router";
import { useTranslation } from "react-i18next";
import { fetchDiscoverPodcasts } from "../../../hooks/podcasts/usePodcasts";
import { usePodcastShowQuery } from "../../../hooks/podcasts/usePodcastShowQuery";
import { Button } from "../../../components/primitives";
import { PodcastDescription } from "../../../components/podcasts/PodcastDescription";
import { AudioItemRow } from "../../../components/ui/AudioItemRow";
import { AudioArtwork } from "../../../components/ui/AudioArtwork";
import { WorkShelfDiscovery } from "../../../components/work-detail/WorkShelfDiscovery";
import { VirtualizedList } from "../../../components/ui/VirtualizedList";
import styles from "../../../components/audiobooks/audiobooks.module.css";

export function PodcastDiscoverPage() {
  const { t } = useTranslation("podcasts");
  const [shows, setShows] = useState<
    Awaited<ReturnType<typeof fetchDiscoverPodcasts>>
  >([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    void fetchDiscoverPodcasts()
      .then(setShows)
      .finally(() => setLoading(false));
  }, []);

  return (
    <div className={styles.homePage}>
      <h2>{t("homeDiscover")}</h2>
      {loading ? (
        <p>…</p>
      ) : (
        <ul className={styles.listRows}>
          {shows.map((show) => (
            <li key={show.id}>
              <Link
                to={`/audiobooks/podcasts/${show.slug}`}
                className={styles.listRow}
              >
                <span className={styles.cardTitle}>{show.title}</span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export function PodcastShowPage({ slug }: { slug: string }) {
  const { t } = useTranslation("podcasts");
  const { user } = useAuth();
  const { show, showQuery, episodes, episodesQuery, unsubscribe } =
    usePodcastShowQuery(slug);

  if (showQuery.isPending) return <p>{t("loading")}</p>;
  if (showQuery.isError || !show) return <p role="alert">{t("showError")}</p>;

  return (
    <div className={styles.detailPage}>
      <header className={styles.detailHero}>
        <h1>{show.title}</h1>
        <ItemTags type="podcast" id={show.id} title={show.title} />
        <WorkShelfDiscovery subjectType="podcast" subjectId={show.id} />

        {show.author ? <p>{t("byAuthor", { author: show.author })}</p> : null}
        {show.description ? (
          <PodcastDescription text={show.description} />
        ) : null}
        {show.local ? (
          <p>{t("localLibrary")}</p>
        ) : show.subscribed ? (
          <Button
            type="button"
            disabled={unsubscribe.isPending}
            onClick={() => unsubscribe.mutate()}
          >
            {t("unsubscribe")}
          </Button>
        ) : (
          <p>{t("discover")}</p>
        )}
      </header>
      {show.subscribed &&
        !show.local &&
        user?.permissions.includes(PERMISSIONS.DOWNLOADS_MANAGE) &&
        user.permissions.includes(PERMISSIONS.FILES_STREAM) && (
          <PodcastDownloads
            key={user.id + ":" + show.id}
            userId={user.id}
            showId={show.id}
            slug={show.slug}
          />
        )}

      <section>
        <h2>{t("episodes")}</h2>
        {episodesQuery.isError && <p role="alert">{t("showError")}</p>}
        {episodes.length === 0 ? (
          episodesQuery.isPending ? (
            <p>{t("loading")}</p>
          ) : (
            <p>{t("noEpisodes")}</p>
          )
        ) : (
          <VirtualizedList
            items={episodes}
            label={t("episodes")}
            className={styles.listRows}
            resetKey={slug}
            estimateSize={88}
            renderItem={(episode, _index, layout) => (
              <AudioItemRow
                key={episode.id}
                layout={layout}
                artwork={
                  <AudioArtwork
                    src={
                      episode.coverFileId || show.coverFileId
                        ? `/api/v1/files/${episode.coverFileId ?? show.coverFileId}/content`
                        : null
                    }
                  />
                }
                title={
                  <Link to={`/audiobooks/podcasts/${slug}/${episode.slug}`}>
                    {episode.title}
                  </Link>
                }
                subtitle={
                  [
                    episode.publishedAt
                      ? new Date(episode.publishedAt).toLocaleDateString()
                      : undefined,
                    episode.durationSeconds
                      ? t("duration", {
                          minutes: Math.round(episode.durationSeconds / 60),
                        })
                      : undefined,
                  ]
                    .filter(Boolean)
                    .join(" · ") || undefined
                }
              />
            )}
          />
        )}
        {episodesQuery.hasNextPage && (
          <div className={styles.loadMore}>
            <Button
              type="button"
              disabled={episodesQuery.isFetchingNextPage}
              onClick={() => void episodesQuery.fetchNextPage()}
            >
              {episodesQuery.isFetchingNextPage
                ? t("loading")
                : t("loadMoreEpisodes")}
            </Button>
          </div>
        )}
      </section>
    </div>
  );
}
