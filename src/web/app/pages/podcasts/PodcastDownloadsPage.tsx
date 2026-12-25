import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router";
import type { PodcastEpisodeListItem } from "@shared/podcasts";
import type { PlaybackManifest } from "@shared/playback";
import { api } from "../../api";
import {
  isActivePlaybackSubject,
  usePlayback,
} from "../../../playback/context/PlaybackContext";
import { useDownloads } from "../../../downloads/useDownloads";
import { AlbumCover } from "../../../components/music/AlbumCover";
import { Button } from "../../../components/primitives";
import { LoadingState } from "../../../components/states";
import { Icon } from "../../../components/icons/Icon";
import {
  UiDownloadIcon,
  UiPauseIcon,
  UiPlayIcon,
  UiQueueIcon,
  UiTrashIcon,
} from "../../../components/icons/ui-icons";
import { formatPodcastDuration } from "../../../components/podcasts/podcast-format";
import { podcastEpisodePath } from "../../../routes/paths";
import mx from "../../../components/music/music-experience.module.css";
import px from "../../../components/podcasts/podcasts-experience.module.css";

export function PodcastDownloadsPage() {
  const { playManifest, state: playbackState, pause, resume } = usePlayback();
  const { startDownload, downloads: deviceDownloads } = useDownloads();
  const [episodes, setEpisodes] = useState<PodcastEpisodeListItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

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

  const offlineRepIds = new Set(
    deviceDownloads
      .filter((d) => d.status === "available")
      .map((d) => d.representationId),
  );

  async function playEp(ep: PodcastEpisodeListItem) {
    if (
      isActivePlaybackSubject(playbackState, "podcast_episode", ep.id) &&
      playbackState.status === "playing"
    ) {
      pause();
      return;
    }
    if (
      isActivePlaybackSubject(playbackState, "podcast_episode", ep.id) &&
      playbackState.status === "paused"
    ) {
      resume();
      return;
    }
    if (!ep.representationId) return;
    setBusyId(ep.id);
    setStatusMsg(null);
    try {
      const mf = await api<{ data: PlaybackManifest }>(
        `/representations/${ep.representationId}/playback`,
      );
      await playManifest({ ...mf.data, sessionMode: "persistent" });
    } catch (err) {
      setStatusMsg(err instanceof Error ? err.message : "Playback failed");
    } finally {
      setBusyId(null);
    }
  }

  async function downloadOffline(ep: PodcastEpisodeListItem) {
    if (!ep.representationId) return;
    setBusyId(ep.id);
    setStatusMsg(null);
    try {
      const mf = await api<{ data: PlaybackManifest }>(
        `/representations/${ep.representationId}/playback`,
      );
      const fileId = mf.data.sources[0]?.fileId;
      if (!fileId) throw new Error("No downloadable file available");
      await startDownload(fileId, ep.representationId);
      setStatusMsg(`Started device-offline download for "${ep.title}".`);
    } catch (err) {
      setStatusMsg(err instanceof Error ? err.message : "Download failed");
    } finally {
      setBusyId(null);
    }
  }

  async function enqueueNext(epId: string) {
    await api("/podcasts/queue", {
      method: "POST",
      body: JSON.stringify({ episodeId: epId, placement: "next" }),
    });
    setStatusMsg("Added to top of Up Next queue.");
  }

  async function runRetention(showSlug: string) {
    setBusyId(`ret:${showSlug}`);
    try {
      const res = await api<{ data: { trimmedCount: number } }>(
        `/podcasts/${encodeURIComponent(showSlug)}/retention`,
        { method: "POST" },
      );
      setStatusMsg(
        `Retention complete: ${res.data.trimmedCount} expired server-cached enclosure${res.data.trimmedCount === 1 ? "" : "s"} trimmed (saved, queued, and local files protected).`,
      );
      await load();
    } finally {
      setBusyId(null);
    }
  }

  return (
    <div className={mx.page}>
      <div className={mx.sectionHeader}>
        <h1 className={mx.sectionTitle}>
          Cached &amp; Local Episodes ({episodes.length})
        </h1>
      </div>
      <p className={mx.itemCardSub}>
        <strong>Server Cached</strong> remote enclosures follow per-show
        retention rules while protecting saved, queued, and in-progress
        episodes. <strong>Local</strong> files are permanent library media and
        are never pruned by retention. <strong>Device Offline</strong> copies
        are stored in this browser and managed under{" "}
        <Link to="/downloads">Offline Downloads</Link>.
      </p>

      {statusMsg && (
        <div className={mx.statusToast} role="status">
          {statusMsg}
        </div>
      )}

      {loading ? (
        <LoadingState />
      ) : episodes.length === 0 ? (
        <p className={mx.itemCardSub}>
          No server-cached or locally imported podcast episodes yet.
        </p>
      ) : (
        <ul className={px.epList}>
          {episodes.map((ep) => {
            const isPlaying =
              isActivePlaybackSubject(
                playbackState,
                "podcast_episode",
                ep.id,
              ) && playbackState.status === "playing";
            const isOffline =
              Boolean(ep.representationId) &&
              offlineRepIds.has(ep.representationId!);
            const isLocal = ep.mediaStorageKind === "local";
            return (
              <li
                key={ep.id}
                className={`${px.epRow} ${isPlaying ? px.epRowActive : ""}`}
              >
                <div className={px.epThumb}>
                  <AlbumCover
                    coverFileId={ep.coverFileId ?? null}
                    title={ep.showTitle ?? ep.title}
                  />
                </div>
                <div className={px.epMain}>
                  <div className={mx.badgeRow}>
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
                    <span className={mx.pill}>
                      {isLocal ? "Local File" : "Server Cached"}
                    </span>
                    {isOffline && (
                      <span className={`${mx.pill} ${mx.pillAccent}`}>
                        Device Offline
                      </span>
                    )}
                    {ep.saved && <span className={mx.pill}>Protected</span>}
                  </div>
                  <span className={px.epSub}>
                    <span>{ep.showTitle}</span>
                    {ep.durationSeconds ? (
                      <span>· {formatPodcastDuration(ep.durationSeconds)}</span>
                    ) : null}
                  </span>
                </div>
                <div className={px.epActions}>
                  <Button
                    type="button"
                    size="sm"
                    variant={isPlaying ? "primary" : "subtle"}
                    iconOnly
                    disabled={busyId === ep.id || !ep.representationId}
                    aria-label={
                      isPlaying ? `Pause ${ep.title}` : `Play ${ep.title}`
                    }
                    title={isPlaying ? "Pause" : "Play"}
                    onClick={() => void playEp(ep)}
                  >
                    <Icon
                      icon={isPlaying ? UiPauseIcon : UiPlayIcon}
                      size="sm"
                    />
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="subtle"
                    iconOnly
                    aria-label={`Play ${ep.title} next`}
                    title="Play Next"
                    onClick={() => void enqueueNext(ep.id)}
                  >
                    <Icon icon={UiQueueIcon} size="sm" />
                  </Button>
                  {!isOffline && ep.representationId && (
                    <Button
                      type="button"
                      size="sm"
                      variant="subtle"
                      iconOnly
                      disabled={busyId === ep.id}
                      aria-label={`Save ${ep.title} for offline playback on this device`}
                      title="Save Offline to Device"
                      onClick={() => void downloadOffline(ep)}
                    >
                      <Icon icon={UiDownloadIcon} size="sm" />
                    </Button>
                  )}
                  {!isLocal && ep.showSlug && (
                    <Button
                      type="button"
                      size="sm"
                      variant="subtle"
                      iconOnly
                      disabled={busyId === `ret:${ep.showSlug}`}
                      aria-label={`Run server cache retention for ${ep.showTitle}`}
                      title="Trim Expired Server Cache"
                      onClick={() => void runRetention(ep.showSlug!)}
                    >
                      <Icon icon={UiTrashIcon} size="sm" />
                    </Button>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
