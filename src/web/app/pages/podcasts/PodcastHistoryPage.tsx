import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router";
import type { PlaybackManifest, RecentPlayback } from "@shared/playback";
import { api } from "../../api";
import {
  isActivePlaybackSubject,
  usePlayback,
} from "../../../playback/context/PlaybackContext";
import { AlbumCover } from "../../../components/music/AlbumCover";
import { Button } from "../../../components/primitives";
import { LoadingState } from "../../../components/states";
import { Icon } from "../../../components/icons/Icon";
import {
  UiPauseIcon,
  UiPlayIcon,
  UiQueueIcon,
} from "../../../components/icons/ui-icons";
import {
  formatPodcastDuration,
  formatPodcastTimestamp,
} from "../../../components/podcasts/podcast-format";
import { podcastEpisodePath } from "../../../routes/paths";
import mx from "../../../components/music/music-experience.module.css";
import px from "../../../components/podcasts/podcasts-experience.module.css";

interface PodcastHistoryEntry {
  id: string;
  episodeId: string;
  episodeTitle: string;
  episodeSlug: string;
  showTitle: string;
  showSlug: string;
  coverFileId?: string | null;
  representationId?: string | null;
  playedAt: string;
  actualListenedSeconds?: number;
  positionSeconds?: number;
  completed?: boolean;
}

export function PodcastHistoryPage() {
  const { playManifest, state: playbackState, pause, resume } = usePlayback();
  const [entries, setEntries] = useState<PodcastHistoryEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [eventsRes, recentRes] = await Promise.all([
        api<{
          data: Array<{
            id: string;
            episodeId: string;
            episodeTitle: string;
            episodeSlug: string;
            showTitle: string;
            showSlug: string;
            coverFileId?: string | null;
            representationId?: string | null;
            playedAt: string;
            actualListenedSeconds: number;
            mediaPositionSeconds: number;
            completed: boolean;
          }>;
        }>("/podcasts/listening-history?limit=60").catch(() => ({ data: [] })),
        api<{ data: { items: RecentPlayback[] } }>(
          "/playback/recent?domain=podcasts&offset=0",
        ).catch(() => ({ data: { items: [] } })),
      ]);

      const merged: PodcastHistoryEntry[] = [];

      for (const ev of eventsRes.data ?? []) {
        merged.push({
          id: ev.id,
          episodeId: ev.episodeId,
          episodeTitle: ev.episodeTitle,
          episodeSlug: ev.episodeSlug,
          showTitle: ev.showTitle,
          showSlug: ev.showSlug,
          coverFileId: ev.coverFileId ?? null,
          representationId: ev.representationId ?? null,
          playedAt: ev.playedAt,
          actualListenedSeconds: ev.actualListenedSeconds,
          positionSeconds: ev.mediaPositionSeconds,
          completed: ev.completed,
        });
      }

      for (const rec of recentRes.data?.items ?? []) {
        if (merged.some((m) => m.representationId === rec.representationId)) {
          continue;
        }
        merged.push({
          id: `rec:${rec.representationId}`,
          episodeId: rec.representationId,
          episodeTitle: rec.title,
          episodeSlug: "",
          showTitle: rec.subtitle ?? "Podcast",
          showSlug: "",
          coverFileId: null,
          representationId: rec.representationId,
          playedAt: rec.updatedAt,
          positionSeconds: rec.locator.positionSeconds,
          completed: rec.locator.completed,
        });
      }

      merged.sort((a, b) => b.playedAt.localeCompare(a.playedAt));
      setEntries(merged);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function playEntry(entry: PodcastHistoryEntry, append: boolean) {
    if (
      !append &&
      isActivePlaybackSubject(
        playbackState,
        "podcast_episode",
        entry.episodeId,
      ) &&
      playbackState.status === "playing"
    ) {
      pause();
      return;
    }
    if (
      !append &&
      isActivePlaybackSubject(
        playbackState,
        "podcast_episode",
        entry.episodeId,
      ) &&
      playbackState.status === "paused"
    ) {
      resume();
      return;
    }
    setBusyId(entry.id);
    setStatusMsg(null);
    try {
      let repId = entry.representationId;
      if (!repId && entry.showSlug && entry.episodeSlug) {
        const prep = await api<{ data: { representationId?: string } }>(
          `/podcasts/${encodeURIComponent(entry.showSlug)}/episodes/${encodeURIComponent(entry.episodeSlug)}/prepare`,
          { method: "POST" },
        );
        repId = prep.data.representationId ?? null;
      }
      if (!repId) return;
      const mf = await api<{ data: PlaybackManifest }>(
        `/representations/${repId}/playback`,
      );
      await playManifest({ ...mf.data, sessionMode: "persistent" }, { append });
      if (append) setStatusMsg(`Added "${entry.episodeTitle}" to queue.`);
    } catch (err) {
      setStatusMsg(err instanceof Error ? err.message : "Playback failed");
    } finally {
      setBusyId(null);
    }
  }

  return (
    <div className={mx.page}>
      <div className={mx.sectionHeader}>
        <h1 className={mx.sectionTitle}>Listening History</h1>
      </div>

      {statusMsg && (
        <div className={mx.statusToast} role="status">
          {statusMsg}
        </div>
      )}

      {loading ? (
        <LoadingState />
      ) : entries.length === 0 ? (
        <p className={mx.itemCardSub}>No podcast listening history yet.</p>
      ) : (
        <ul className={px.epList}>
          {entries.map((entry) => {
            const isPlaying =
              isActivePlaybackSubject(
                playbackState,
                "podcast_episode",
                entry.episodeId,
              ) && playbackState.status === "playing";
            return (
              <li
                key={entry.id}
                className={`${px.epRow} ${isPlaying ? px.epRowActive : ""}`}
              >
                <div className={px.epThumb}>
                  <AlbumCover
                    coverFileId={entry.coverFileId ?? null}
                    title={entry.showTitle}
                  />
                </div>
                <div className={px.epMain}>
                  <div className={mx.badgeRow}>
                    {entry.showSlug && entry.episodeSlug ? (
                      <Link
                        to={podcastEpisodePath(
                          entry.showSlug,
                          entry.episodeSlug,
                        )}
                        className={px.epTitle}
                      >
                        {entry.episodeTitle}
                      </Link>
                    ) : (
                      <span className={px.epTitle}>{entry.episodeTitle}</span>
                    )}
                    {entry.completed && <span className={mx.pill}>Played</span>}
                  </div>
                  <span className={px.epSub}>
                    <span>{entry.showTitle}</span>
                    <span>· {new Date(entry.playedAt).toLocaleString()}</span>
                    {entry.actualListenedSeconds ? (
                      <span>
                        · Listened{" "}
                        {formatPodcastDuration(entry.actualListenedSeconds)}
                      </span>
                    ) : entry.positionSeconds ? (
                      <span>
                        · At {formatPodcastTimestamp(entry.positionSeconds)}
                      </span>
                    ) : null}
                  </span>
                </div>
                <div className={px.epActions}>
                  <Button
                    type="button"
                    size="sm"
                    variant={isPlaying ? "primary" : "subtle"}
                    iconOnly
                    disabled={busyId === entry.id}
                    aria-label={
                      isPlaying
                        ? `Pause ${entry.episodeTitle}`
                        : `Play ${entry.episodeTitle}`
                    }
                    title={
                      isPlaying
                        ? "Pause"
                        : entry.completed
                          ? "Replay"
                          : "Resume"
                    }
                    onClick={() => void playEntry(entry, false)}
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
                    disabled={busyId === entry.id}
                    aria-label={`Add ${entry.episodeTitle} to queue`}
                    title="Add to Queue"
                    onClick={() => void playEntry(entry, true)}
                  >
                    <Icon icon={UiQueueIcon} size="sm" />
                  </Button>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
