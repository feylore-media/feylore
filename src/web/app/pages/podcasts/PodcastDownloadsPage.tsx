import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router";
import type { PodcastEpisodeListItem } from "@shared/podcasts";
import { api } from "../../api";
import { LoadingState } from "../../../components/states";
import { podcastEpisodePath } from "../../../routes/paths";
import mx from "../../../components/music/music-experience.module.css";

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
        protect saved/pinned, in-progress, and local imported recordings.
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
        <ol className={mx.trackList}>
          {episodes.map((ep, i) => (
            <li key={ep.id} className={mx.trackRow}>
              <span className={mx.trackNum}>{i + 1}</span>
              <div className={mx.trackMain}>
                <Link
                  to={
                    ep.showSlug
                      ? podcastEpisodePath(ep.showSlug, ep.slug)
                      : "/podcasts"
                  }
                  className={mx.trackTitle}
                  style={{ textDecoration: "none" }}
                >
                  {ep.title}
                </Link>
                <span className={mx.trackSub}>
                  {ep.showTitle} ·{" "}
                  {(ep.mediaStorageKind ?? "cached").toUpperCase()}
                  {ep.saved ? " · Protected (Saved)" : ""}
                </span>
              </div>
              <span className={mx.pill}>
                {ep.mediaStorageKind === "local" ? "Local" : "Cached"}
              </span>
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}
