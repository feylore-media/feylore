import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router";
import type { PodcastEpisodeListItem } from "@shared/podcasts";
import { api } from "../../api";
import { AlbumCover } from "../../../components/music/AlbumCover";
import { LoadingState } from "../../../components/states";
import { formatPodcastDuration } from "../../../components/podcasts/podcast-format";
import { podcastEpisodePath } from "../../../routes/paths";
import mx from "../../../components/music/music-experience.module.css";
import px from "../../../components/podcasts/podcasts-experience.module.css";

export function PodcastDownloadsPage() {
  const [episodes, setEpisodes] = useState<PodcastEpisodeListItem[]>([]);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await api<{ data: PodcastEpisodeListItem[] }>(
        "/podcasts/inbox?status=downloaded&limit=100",
      );
      setEpisodes(res.data ?? []);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <div className={mx.page}>
      <div className={mx.sectionHeader}>
        <h1 className={mx.sectionTitle}>
          Cached &amp; Local Episodes ({episodes.length})
        </h1>
      </div>
      <p className={mx.itemCardSub}>
        Server-cached remote enclosures follow per-show retention rules and
        protect saved, queued, in-progress, and local imported recordings.
        Device-specific offline copies are managed under{" "}
        <Link to="/downloads">Offline Downloads</Link>.
      </p>

      {loading ? (
        <LoadingState />
      ) : episodes.length === 0 ? (
        <p className={mx.itemCardSub}>
          No cached or locally imported podcast episodes yet.
        </p>
      ) : (
        <ul className={px.epList}>
          {episodes.map((ep) => (
            <li key={ep.id} className={px.epRow}>
              <div className={px.epThumb}>
                <AlbumCover
                  coverFileId={ep.coverFileId ?? null}
                  title={ep.showTitle ?? ep.title}
                />
              </div>
              <div className={px.epMain}>
                <Link
                  to={
                    ep.showSlug
                      ? podcastEpisodePath(ep.showSlug, ep.slug)
                      : "/podcasts"
                  }
                  className={px.epTitle}
                >
                  {ep.title}
                </Link>
                <span className={px.epSub}>
                  <span>{ep.showTitle}</span>
                  {ep.durationSeconds ? (
                    <span>· {formatPodcastDuration(ep.durationSeconds)}</span>
                  ) : null}
                  <span>
                    · {(ep.mediaStorageKind ?? "cached").toUpperCase()}
                  </span>
                  {ep.saved && <span>· Protected (Saved)</span>}
                </span>
              </div>
              <span className={mx.pill}>
                {ep.mediaStorageKind === "local" ? "Local" : "Cached"}
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
