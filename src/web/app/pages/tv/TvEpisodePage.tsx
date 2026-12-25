import { useCallback, useEffect, useMemo, useState } from "react";
import { Link, useParams } from "react-router";
import { useTranslation } from "react-i18next";
import type { PlaybackManifest } from "@shared/playback";
import type { TvEpisodeDetail } from "@shared/tv";
import type {
  VideoMarkerPublic,
  WatchOccurrencePublic,
} from "@shared/video-domain";
import { api } from "../../api";
import { useTvEpisode } from "../../../hooks/tv/useTvEpisode";
import { Button, ButtonLink } from "../../../components/primitives";
import { StatusIndicator } from "../../../components/ui";
import { ErrorState, LoadingState } from "../../../components/states";
import {
  isActivePlaybackSubject,
  usePlayback,
} from "../../../playback/context/PlaybackContext";
import { useDownloads } from "../../../downloads/useDownloads";
import { ItemTags } from "../ItemTags";
import { WorkShelfDiscovery } from "../../../components/work-detail/WorkShelfDiscovery";
import { SubjectRatingControl } from "../../../components/ratings/SubjectRatingControl";
import { tvEpisodePath, tvShowPath } from "../../../routes/paths";
import styles from "../../../components/video/video-experience.module.css";

function formatRuntime(seconds: number | null | undefined): string | null {
  if (seconds == null || seconds <= 0) return null;
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  if (h > 0) return `${h}h ${m}m`;
  return `${m}m`;
}

function formatTimestamp(seconds: number): string {
  const m = Math.floor(seconds / 60);
  const s = Math.floor(seconds % 60);
  return `${m}:${String(s).padStart(2, "0")}`;
}

function selectPrimaryRepresentationId(
  episode: TvEpisodeDetail,
): string | null {
  const progressRepId = episode.userState.progressRepresentationId;
  if (
    progressRepId &&
    episode.representations.some((r) => r.id === progressRepId)
  ) {
    return progressRepId;
  }
  return episode.representations[0]?.id ?? null;
}

async function playEpisode(
  episode: TvEpisodeDetail,
  playManifest: (
    manifest: PlaybackManifest,
    options?: { append?: boolean },
  ) => Promise<void>,
) {
  const currentRes = await api<{ data: PlaybackManifest }>(
    `/tv/episodes/${episode.id}/playback`,
  );
  await playManifest({
    ...currentRes.data,
    sessionMode: "persistent",
  });
}

export function TvEpisodePage() {
  const { t } = useTranslation("tv");
  const { t: td } = useTranslation("downloads");
  const {
    slug,
    season: seasonParam,
    episode: episodeParam,
  } = useParams<{
    slug: string;
    season: string;
    episode: string;
  }>();
  const { episode, loading, error } = useTvEpisode(
    slug,
    seasonParam,
    episodeParam,
  );
  const { playManifest, state: playbackState, pause, resume } = usePlayback();
  const { getDownloadForFile, startDownload, activeProgress } = useDownloads();

  const [startingPlayback, setStartingPlayback] = useState(false);
  const [playError, setPlayError] = useState<string | null>(null);
  const [watches, setWatches] = useState<WatchOccurrencePublic[]>([]);
  const [markers, setMarkers] = useState<VideoMarkerPublic[]>([]);
  const [busy, setBusy] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  const loadMeta = useCallback(async () => {
    if (!episode) return;
    try {
      const [watchRes, markerRes] = await Promise.all([
        api<{
          data: { watchCount: number; occurrences: WatchOccurrencePublic[] };
        }>(`/video/tv_episode/${episode.id}/watches`),
        api<{ data: VideoMarkerPublic[] }>(
          `/video/tv_episode/${episode.id}/markers`,
        ),
      ]);
      setWatches(watchRes.data?.occurrences ?? []);
      setMarkers(markerRes.data ?? []);
    } catch {
      // Non-blocking
    }
  }, [episode]);

  useEffect(() => {
    void loadMeta();
  }, [loadMeta]);

  const primaryRepresentationId = useMemo(
    () => (episode ? selectPrimaryRepresentationId(episode) : null),
    [episode],
  );

  const primaryRep = episode?.representations.find(
    (r) => r.id === primaryRepresentationId,
  );
  const primaryFileId =
    primaryRep?.files.find((f) => f.role === "content")?.id ??
    primaryRep?.files[0]?.id;
  const videoDownload = primaryFileId
    ? getDownloadForFile(primaryFileId)
    : undefined;

  const isThisEpisodeActive = useMemo(
    () =>
      episode
        ? isActivePlaybackSubject(playbackState, "tv_episode", episode.id)
        : false,
    [episode, playbackState],
  );

  const isThisEpisodePlaying = useMemo(
    () =>
      isThisEpisodeActive &&
      (playbackState.status === "playing" ||
        playbackState.status === "loading"),
    [isThisEpisodeActive, playbackState.status],
  );

  const handlePlay = useCallback(async () => {
    if (!episode) return;
    if (
      isThisEpisodeActive &&
      playbackState.status === "paused" &&
      playbackState.currentItem?.representationId === primaryRepresentationId
    ) {
      resume();
      return;
    }
    if (
      isThisEpisodeActive &&
      (playbackState.status === "playing" || playbackState.status === "loading")
    ) {
      pause();
      return;
    }
    setPlayError(null);
    setStartingPlayback(true);
    try {
      if (primaryRepresentationId) {
        await playEpisode(episode, playManifest);
      } else {
        throw new Error(t("playError"));
      }
    } catch (err) {
      setPlayError(err instanceof Error ? err.message : t("playError"));
    } finally {
      setStartingPlayback(false);
    }
  }, [
    episode,
    isThisEpisodeActive,
    pause,
    playManifest,
    playbackState.currentItem?.representationId,
    playbackState.status,
    primaryRepresentationId,
    resume,
    t,
  ]);

  if (loading) return <LoadingState />;
  if (error || !episode || !slug || !seasonParam) {
    return <ErrorState message={error ?? t("episodeNotFound")} />;
  }

  async function handleDownload() {
    if (!primaryRep || !primaryFileId) return;
    await startDownload(primaryFileId, primaryRep.id);
  }

  async function logWatch() {
    setBusy(true);
    setStatusMessage(null);
    try {
      await api(`/video/tv_episode/${episode!.id}/watches`, {
        method: "POST",
        body: JSON.stringify({ source: "manual" }),
      });
      await loadMeta();
      setStatusMessage("Watch logged");
    } finally {
      setBusy(false);
    }
  }

  async function resetProgress() {
    setBusy(true);
    setStatusMessage(null);
    try {
      await api(`/video/tv_episode/${episode!.id}/progress/reset`, {
        method: "POST",
      });
      setStatusMessage("Resume position reset (watch history preserved)");
    } finally {
      setBusy(false);
    }
  }

  function renderDownloadLabel() {
    if (!primaryRep || !primaryFileId) return td("download");
    if (videoDownload?.status === "available") return td("downloaded");
    if (
      videoDownload?.status === "queued" ||
      videoDownload?.status === "in_progress"
    ) {
      const p = videoDownload.id ? activeProgress[videoDownload.id] : undefined;
      if (p != null && videoDownload.bytesTotal) {
        return td("progress", {
          percent: Math.min(100, Math.round((p / videoDownload.bytesTotal) * 100)),
        });
      }
      return td("downloading");
    }
    if (videoDownload?.status === "failed") return td("retry");
    return td("download");
  }

  const downloadDisabled =
    videoDownload?.status === "queued" ||
    videoDownload?.status === "in_progress" ||
    videoDownload?.status === "available";

  const progress = episode.userState.progress;
  const progressPct =
    progress?.durationSeconds && progress.positionSeconds > 0
      ? Math.round((progress.positionSeconds / progress.durationSeconds) * 100)
      : null;
  const hasProgress = progressPct != null && progressPct > 0;
  const runtime = formatRuntime(episode.runtimeSeconds);
  const nextEp = episode.nextEpisode;
  const epCode = `S${String(episode.seasonNumber).padStart(2, "0")}E${String(episode.episodeNumber).padStart(2, "0")}`;
  const stillSrc = episode.coverFileId
    ? `/api/v1/files/${episode.coverFileId}/content`
    : null;

  function playButtonLabel(): string {
    if (isThisEpisodeActive && isThisEpisodePlaying) return t("pause");
    if (isThisEpisodeActive && playbackState.status === "paused") {
      return t("continueWatching");
    }
    return hasProgress ? t("continueWatching") : t("watch");
  }

  return (
    <div className={styles.page}>
      <section className={styles.heroCard} aria-label={episode.title}>
        <div className={styles.backdropWrap}>
          {stillSrc && (
            <img
              src={stillSrc}
              alt=""
              className={styles.backdropImg}
              aria-hidden="true"
            />
          )}
          <div className={styles.backdropScrim} aria-hidden="true" />
          <Link to={tvShowPath(slug)} className={styles.heroBreadcrumb}>
            ← {episode.showTitle} · Season {episode.seasonNumber}
          </Link>
        </div>

        <div
          className={styles.heroMetaCol}
          style={{ padding: "var(--space-5) var(--space-6)" }}
        >
          <div className={styles.titleRow}>
            <h1 className={styles.title}>
              {epCode}: {episode.title}
            </h1>
            {episode.userState.completed ? (
              <StatusIndicator role="success" label="Watched" />
            ) : hasProgress ? (
              <StatusIndicator
                role="warning"
                label={`In Progress · ${progressPct}%`}
              />
            ) : null}
          </div>

          <div className={styles.metaStrip}>
            <span>{episode.showTitle}</span>
            <span className={styles.metaDot}>
              Season {episode.seasonNumber}, Episode {episode.episodeNumber}
            </span>
            {episode.airDate && (
              <span className={styles.metaDot}>{episode.airDate}</span>
            )}
            {runtime && <span className={styles.metaDot}>{runtime}</span>}
            {watches.length > 0 && (
              <span className={styles.metaDot}>Watched {watches.length}×</span>
            )}
          </div>

          {playError && (
            <div className={styles.statusToast} role="alert">
              {playError}
            </div>
          )}

          <div className={styles.actionBar}>
            {primaryRepresentationId ? (
              <Button
                variant="primary"
                type="button"
                disabled={startingPlayback}
                onClick={() => void handlePlay()}
              >
                {startingPlayback ? t("loading") : playButtonLabel()}
              </Button>
            ) : (
              <Button
                variant="primary"
                type="button"
                disabled={busy}
                onClick={() => void logWatch()}
              >
                {watches.length > 0 ? "Log Rewatch" : "Mark Watched"}
              </Button>
            )}

            {primaryRepresentationId && (
              <Button
                type="button"
                disabled={busy}
                onClick={() => void logWatch()}
              >
                {watches.length > 0 ? "Log Rewatch" : "Mark Watched"}
              </Button>
            )}

            {primaryFileId && (
              <Button
                type="button"
                onClick={() => void handleDownload()}
                disabled={downloadDisabled}
              >
                {renderDownloadLabel()}
              </Button>
            )}

            {hasProgress && (
              <Button
                type="button"
                disabled={busy}
                onClick={() => void resetProgress()}
              >
                Reset Progress
              </Button>
            )}
          </div>

          {statusMessage && (
            <div className={styles.statusToast} role="status">
              {statusMessage}
            </div>
          )}
        </div>
      </section>

      <div className={styles.twoColGrid}>
        <div className={styles.section}>
          {episode.description && (
            <section className={styles.section}>
              <h2 className={styles.sectionTitle}>{t("description")}</h2>
              <p className={styles.synopsis}>{episode.description}</p>
            </section>
          )}

          {nextEp && (
            <section className={styles.section}>
              <h2 className={styles.sectionTitle}>Up Next</h2>
              <div className={styles.itemCard}>
                <div className={styles.itemCardMain}>
                  <span className={styles.itemCardTitle}>
                    S{String(nextEp.seasonNumber).padStart(2, "0")}E
                    {String(nextEp.episodeNumber).padStart(2, "0")} ·{" "}
                    {nextEp.title}
                  </span>
                  <span className={styles.itemCardSub}>
                    Next episode in {episode.showTitle}
                  </span>
                </div>
                <ButtonLink
                  to={tvEpisodePath(
                    slug,
                    nextEp.seasonNumber,
                    nextEp.episodeNumber,
                  )}
                  variant="primary"
                >
                  Open Episode
                </ButtonLink>
              </div>
            </section>
          )}

          {markers.length > 0 && (
            <section className={styles.section}>
              <h2 className={styles.sectionTitle}>Skip Markers</h2>
              <div className={styles.cardList}>
                {markers.map((m) => (
                  <div key={m.id} className={styles.itemCard}>
                    <div className={styles.itemCardMain}>
                      <span className={styles.itemCardTitle}>
                        {m.label ?? m.markerType.replace(/_/g, " ")}
                      </span>
                      <span className={styles.itemCardSub}>
                        {formatTimestamp(m.startSeconds)} –{" "}
                        {formatTimestamp(m.endSeconds)} · {m.source}
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            </section>
          )}

          {episode.representations.length > 0 && (
            <section className={styles.section}>
              <h2 className={styles.sectionTitle}>Technical Versions</h2>
              <div className={styles.cardList}>
                {episode.representations.map((rep) => (
                  <div key={rep.id} className={styles.itemCard}>
                    <div className={styles.itemCardMain}>
                      <span className={styles.itemCardTitle}>
                        {rep.format.toUpperCase()}
                      </span>
                      <span className={styles.itemCardSub}>
                        {rep.files.length} file(s)
                        {rep.runtimeSeconds
                          ? ` · ${formatRuntime(rep.runtimeSeconds)}`
                          : ""}
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            </section>
          )}

          <div className={styles.section}>
            <ItemTags
              type="tv_episode"
              id={episode.id}
              title={episode.title}
            />
            <WorkShelfDiscovery
              subjectType="tv_episode"
              subjectId={episode.id}
            />
          </div>
        </div>

        <div className={styles.section}>
          <SubjectRatingControl
            subjectType="tv_episode"
            subjectId={episode.id}
            moduleId="tv"
          />
        </div>
      </div>
    </div>
  );
}
