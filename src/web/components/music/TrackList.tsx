import { useIncompleteDownloads } from "../../downloads/useIncompleteDownloads";
import { playbackDownloadUrl } from "../../downloads/playback";
import { usePlaylists } from "../../hooks/music/usePlaylists";
import { useState } from "react";
import type { PlaybackManifest } from "@shared/playback";
import { PERMISSIONS } from "@shared/permissions";
import { useAccountApi } from "../../app/useAccountApi";
import { usePermission } from "../../app/auth-context";
import { usePlayback } from "../../playback/context/PlaybackContext";
import { useDownloads } from "../../downloads/useDownloads";
import { AudioItemRow } from "../ui/AudioItemRow";
import { AudioArtwork } from "../ui/AudioArtwork";
import { VirtualizedList } from "../ui/VirtualizedList";
import { useTranslation } from "react-i18next";
import type { TrackListItem } from "@shared/music";
import { Icon } from "../icons/Icon";
import { UiPauseIcon, UiPlayIcon, UiQueueIcon } from "../icons/ui-icons";
import styles from "./music.module.css";

function formatDuration(seconds: number | null): string {
  if (seconds == null || seconds <= 0) return "—";
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  return `${m}:${String(s).padStart(2, "0")}`;
}

export interface TrackListProps {
  tracks: TrackListItem[];
  playlist?: { slug: string; reload: () => void; retry: () => void };
  onPlayTrack?: (track: TrackListItem) => void;
  activeTrackId?: string | null;
}

export function TrackList({
  tracks,
  onPlayTrack,
  activeTrackId,
  playlist,
}: TrackListProps) {
  const api = useAccountApi();
  const { t } = useTranslation("music");

  const { state, pause, resume, playManifest } = usePlayback();
  const canDownload = usePermission(PERMISSIONS.DOWNLOADS_MANAGE);
  const { downloads, startDownload, repairDownload, removeDownload } =
    useDownloads(canDownload);
  const incomplete = useIncompleteDownloads(downloads);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  async function handle(id: string, download: boolean, repairId?: string) {
    setBusy(true);
    setError(false);
    try {
      if (repairId) {
        const row = downloads.find((d) => d.id === repairId);
        if (!row) return;
        const manifest = `/api/v1/representations/${id}/playback`;
        if (row.preparePayload?.urls.includes(manifest)) {
          await repairDownload(repairId);
        } else {
          // File-only downloads predate playback manifests. A cache refill
          // cannot add URLs. Prepare a replacement before retiring the old copy.
          const next = await startDownload(row.fileId, id, true);
          if (next !== repairId) await removeDownload(repairId);
        }
        return;
      }
      const { data } = await api<{ data: PlaybackManifest }>(
        `/representations/${id}/playback`,
      );
      if (download) await startDownload(data.sources[0]!.fileId, id);
      else await playManifest(data, { append: true });
    } catch {
      setError(true);
    } finally {
      setBusy(false);
    }
  }
  const canEdit = usePermission(PERMISSIONS.MUSIC_WRITE);
  const { playlists } = usePlaylists(canEdit && !playlist);
  const [message, setMessage] = useState("");
  async function edit(
    slug: string,
    index: number,
    action: "add" | "remove" | "up" | "down",
  ) {
    const base = `/music/playlists/${encodeURIComponent(slug)}`;
    const trackId = tracks[index]!.id;
    setBusy(true);
    setMessage("");
    try {
      if (action === "add") {
        await api(base + "/tracks", {
          method: "POST",
          body: JSON.stringify({ trackId }),
        });
        setMessage(
          t("addedTrack", {
            title: tracks[index]!.title,
            name: playlists.find((p) => p.slug === slug)?.name,
          }),
        );
      } else if (action === "remove") {
        await api(base + "/tracks/" + trackId, { method: "DELETE" });
      } else {
        const trackIds = tracks.map((t) => t.id);
        const dest = index + (action === "up" ? -1 : 1);
        trackIds[index] = trackIds[dest]!;
        trackIds[dest] = trackId;
        await api(base + "/reorder", {
          method: "PUT",
          body: JSON.stringify({ trackIds }),
        });
      }
      playlist?.reload();
    } catch {
      if (action === "up" || action === "down") playlist?.retry();
      else setMessage(t("playlistError"));
    } finally {
      setBusy(false);
    }
  }
  if (tracks.length === 0) return null;

  return (
    <>
      {message && <p role="status">{message}</p>}
      {error && <p role="alert">{t("trackError")}</p>}
      <VirtualizedList
        items={tracks}
        label={t("tracks")}
        className={styles.trackList}
        ordered
        resetKey={playlist?.slug ?? tracks[0]?.id}
        estimateSize={76}
        renderItem={(track, index, layout) => {
          const id = track.representationId;
          const active = activeTrackId === track.id;
          const playing = active && state.status === "playing";
          const existing = downloads.find(
            (d) =>
              d.status !== "failed" &&
              (d.preparePayload?.representationId ?? d.representationId) === id,
          );
          const repair =
            existing &&
            (existing.status === "in_progress" ||
              (existing.status === "available" &&
                (!playbackDownloadUrl(existing) ||
                  incomplete.has(existing.id))))
              ? existing.id
              : undefined;
          return (
            <AudioItemRow
              key={track.id}
              marker={track.trackNumber ?? index + 1}
              layout={layout}
              artwork={<AudioArtwork src={track.artworkUrl} />}
              playbackState={
                active &&
                (state.status === "playing" || state.status === "paused")
                  ? {
                      state: state.status,
                      label: t(
                        state.status === "playing"
                          ? "statusPlaying"
                          : "statusPaused",
                      ),
                    }
                  : undefined
              }
              title={track.title}
              subtitle={
                track.artists.length > 0 ? track.artists.join(", ") : undefined
              }
              duration={formatDuration(track.durationSeconds)}
              actions={
                <div className={styles.trackActions}>
                  {onPlayTrack && id && (
                    <>
                      <button
                        type="button"
                        className={styles.trackIconButton}
                        aria-label={t(
                          playing ? "pauseTrackTitle" : "playTrackTitle",
                          { title: track.title },
                        )}
                        aria-pressed={playing}
                        onClick={() =>
                          playing
                            ? pause()
                            : active && state.status === "paused"
                              ? resume()
                              : onPlayTrack(track)
                        }
                      >
                        <Icon
                          icon={playing ? UiPauseIcon : UiPlayIcon}
                          size="sm"
                        />
                      </button>
                      <button
                        type="button"
                        className={styles.trackIconButton}
                        aria-label={t("queueTrackTitle", {
                          title: track.title,
                        })}
                        title={t("queueTrack")}
                        disabled={busy}
                        onClick={() => void handle(id, false)}
                      >
                        <Icon icon={UiQueueIcon} size="sm" />
                      </button>
                      {canDownload && (
                        <button
                          type="button"
                          className={styles.playButton}
                          disabled={busy || (!!existing && !repair)}
                          onClick={() => void handle(id, true, repair)}
                        >
                          {t(
                            repair
                              ? "repairTrack"
                              : existing?.status === "available"
                                ? "savedTrack"
                                : existing
                                  ? "savingTrack"
                                  : "downloadTrack",
                          )}
                        </button>
                      )}
                    </>
                  )}
                  {canEdit && playlist && (
                    <>
                      <button
                        type="button"
                        className={styles.playButton}
                        disabled={busy || index === 0}
                        onClick={() => void edit(playlist.slug, index, "up")}
                      >
                        {t("moveUp")}
                      </button>
                      <button
                        type="button"
                        className={styles.playButton}
                        disabled={busy || index === tracks.length - 1}
                        onClick={() => void edit(playlist.slug, index, "down")}
                      >
                        {t("moveDown")}
                      </button>
                      <button
                        type="button"
                        className={styles.playButton}
                        disabled={busy}
                        onClick={() =>
                          void edit(playlist.slug, index, "remove")
                        }
                      >
                        {t("removeTrack")}
                      </button>
                    </>
                  )}
                  {canEdit && !playlist && playlists.length > 0 && (
                    <select
                      className={styles.playButton}
                      aria-label={t("addTitle", { title: track.title })}
                      disabled={busy}
                      value=""
                      onChange={(e) => {
                        if (e.target.value)
                          void edit(e.target.value, index, "add");
                      }}
                    >
                      <option value="" disabled>
                        {t("addPlaylist")}
                      </option>
                      {playlists.map((p) => (
                        <option key={p.id} value={p.slug}>
                          {p.name}
                        </option>
                      ))}
                    </select>
                  )}
                </div>
              }
            />
          );
        }}
      />
    </>
  );
}
