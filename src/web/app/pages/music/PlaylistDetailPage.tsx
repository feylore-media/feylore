import { useCallback, useMemo, useState } from "react";
import { Link, useParams } from "react-router";
import { useTranslation } from "react-i18next";
import type { PlaybackManifest } from "@shared/playback";
import type { TrackListItem } from "@shared/music";
import { useAccountApi } from "../../useAccountApi";
import { usePlaylistDetail } from "../../../hooks/music/usePlaylists";
import { LoadingState } from "../../../components/states";
import { Button } from "../../../components/primitives";
import { Icon } from "../../../components/icons/Icon";
import {
  UiPauseIcon,
  UiPlayIcon,
  UiTrashIcon,
} from "../../../components/icons/ui-icons";
import {
  isActivePlaybackSubject,
  usePlayback,
} from "../../../playback/context/PlaybackContext";
import { albumPath } from "../../../routes/paths";
import mx from "../../../components/music/music-experience.module.css";

function formatDuration(seconds: number | null | undefined): string {
  if (!seconds || seconds <= 0) return "—";
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  return `${m}:${String(s).padStart(2, "0")}`;
}

export function PlaylistDetailPage() {
  const api = useAccountApi();
  const { t } = useTranslation("music");
  const { slug } = useParams<{ slug: string }>();
  const { playlist, loading, error, reload } = usePlaylistDetail(slug);
  const { playManifest, state: playbackState, pause, resume } = usePlayback();
  const [startingPlayback, setStartingPlayback] = useState(false);
  const [busy, setBusy] = useState(false);
  const [playError, setPlayError] = useState<string | null>(null);

  const mosaicArtworks = useMemo(() => {
    if (!playlist) return [];
    const unique: string[] = [];
    for (const tr of playlist.tracks) {
      if (tr.artworkUrl && !unique.includes(tr.artworkUrl)) {
        unique.push(tr.artworkUrl);
      }
      if (unique.length >= 4) break;
    }
    return unique;
  }, [playlist]);

  const handlePlayAll = useCallback(
    async (shuffle = false) => {
      if (!playlist || playlist.tracks.length === 0) return;
      setPlayError(null);
      setStartingPlayback(true);
      try {
        const playable = playlist.tracks.filter((tr) => tr.representationId);
        if (shuffle) {
          for (let i = playable.length - 1; i > 0; i--) {
            const j = Math.floor(Math.random() * (i + 1));
            [playable[i], playable[j]] = [playable[j]!, playable[i]!];
          }
        }
        for (let i = 0; i < playable.length; i++) {
          const track = playable[i]!;
          const manifestRes = await api<{ data: PlaybackManifest }>(
            `/representations/${track.representationId}/playback`,
          );
          await playManifest(
            { ...manifestRes.data, sessionMode: "persistent" },
            i > 0 ? { append: true } : undefined,
          );
        }
      } catch (err) {
        setPlayError(err instanceof Error ? err.message : t("playError"));
      } finally {
        setStartingPlayback(false);
      }
    },
    [playlist, playManifest, t, api],
  );

  const handlePlayTrack = useCallback(
    async (track: TrackListItem) => {
      if (!track.representationId) return;
      if (
        isActivePlaybackSubject(playbackState, "track", track.id) &&
        playbackState.status === "playing"
      ) {
        pause();
        return;
      }
      if (
        isActivePlaybackSubject(playbackState, "track", track.id) &&
        playbackState.status === "paused"
      ) {
        resume();
        return;
      }
      setPlayError(null);
      setStartingPlayback(true);
      try {
        const manifestRes = await api<{ data: PlaybackManifest }>(
          `/representations/${track.representationId}/playback`,
        );
        await playManifest({
          ...manifestRes.data,
          sessionMode: "persistent",
        });
      } catch (err) {
        setPlayError(err instanceof Error ? err.message : t("playError"));
      } finally {
        setStartingPlayback(false);
      }
    },
    [api, pause, playManifest, playbackState, resume, t],
  );

  async function moveEntry(index: number, delta: -1 | 1) {
    if (!playlist) return;
    const target = index + delta;
    if (target < 0 || target >= playlist.tracks.length) return;
    const entryIds = playlist.tracks
      .map((tr) => tr.playlistEntryId)
      .filter((id): id is string => Boolean(id));
    if (entryIds.length !== playlist.tracks.length) return;
    const next = [...entryIds];
    const [moved] = next.splice(index, 1);
    next.splice(target, 0, moved!);
    setBusy(true);
    try {
      await api(
        `/music/playlists/${encodeURIComponent(playlist.slug)}/reorder`,
        {
          method: "PATCH",
          body: JSON.stringify({ entryIds: next }),
        },
      );
      reload();
    } finally {
      setBusy(false);
    }
  }

  async function queueAll() {
    if (!playlist) return;
    setStartingPlayback(true);
    try {
      for (const tr of playlist.tracks) {
        if (!tr.representationId) continue;
        const mf = await api<{ data: PlaybackManifest }>(
          `/representations/${tr.representationId}/playback`,
        );
        await playManifest(
          { ...mf.data, sessionMode: "persistent" },
          { append: true },
        );
      }
    } finally {
      setStartingPlayback(false);
    }
  }

  async function removeEntry(track: TrackListItem) {
    if (!playlist) return;
    setBusy(true);
    try {
      if (track.playlistEntryId) {
        await api(
          `/music/playlists/${encodeURIComponent(playlist.slug)}/entries/${track.playlistEntryId}`,
          { method: "DELETE" },
        );
      } else {
        await api(
          `/music/playlists/${encodeURIComponent(playlist.slug)}/tracks/${track.id}`,
          { method: "DELETE" },
        );
      }
      reload();
    } finally {
      setBusy(false);
    }
  }

  if (loading) return <LoadingState />;
  if (error || !playlist) {
    return <p className={mx.itemCardSub}>{error ?? t("loadError")}</p>;
  }

  const totalSec = playlist.tracks.reduce(
    (s, tr) => s + (tr.durationSeconds ?? 0),
    0,
  );
  const totalLabel =
    totalSec > 0 ? `${Math.max(1, Math.round(totalSec / 60))} min` : null;

  return (
    <div className={mx.page}>
      <section className={mx.heroCard} aria-label={playlist.name}>
        <div className={mx.breadcrumbRow}>
          <Link to="/music/playlists" className={mx.breadcrumbLink}>
            ← {t("playlists")}
          </Link>
        </div>

        <div className={mx.heroGrid}>
          <div className={mx.artworkBox}>
            {mosaicArtworks.length >= 4 ? (
              <div className={mx.mosaic}>
                {mosaicArtworks.map((src, i) => (
                  <img key={i} src={src} alt="" />
                ))}
              </div>
            ) : mosaicArtworks[0] ? (
              <img src={mosaicArtworks[0]} alt={playlist.name} />
            ) : (
              <div
                style={{
                  width: "100%",
                  height: "100%",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  fontSize: "2.5rem",
                  fontFamily: "var(--font-display)",
                  color: "var(--color-text-muted)",
                }}
              >
                {playlist.name.slice(0, 1).toUpperCase()}
              </div>
            )}
          </div>

          <div className={mx.heroMeta}>
            <div className={mx.badgeRow}>
              <span className={`${mx.pill} ${mx.pillAccent}`}>PLAYLIST</span>
            </div>
            <h1 className={mx.title}>{playlist.name}</h1>
            {playlist.description && (
              <p className={mx.artistLine}>{playlist.description}</p>
            )}
            <div className={mx.factStrip}>
              <span className={mx.factItem}>
                {playlist.tracks.length}{" "}
                {playlist.tracks.length === 1 ? "track" : "tracks"}
              </span>
              {totalLabel && <span className={mx.factItem}>{totalLabel}</span>}
            </div>
          </div>

          <div className={mx.actionBar}>
            <Button
              type="button"
              variant="primary"
              disabled={startingPlayback || playlist.tracks.length === 0}
              onClick={() => void handlePlayAll(false)}
            >
              <Icon icon={UiPlayIcon} size="sm" />
              <span>{startingPlayback ? t("loading") : t("play")}</span>
            </Button>
            {playlist.tracks.length > 1 && (
              <Button
                type="button"
                disabled={startingPlayback}
                onClick={() => void handlePlayAll(true)}
              >
                Shuffle
              </Button>
            )}
            {playlist.tracks.length > 0 && (
              <Button
                type="button"
                variant="subtle"
                disabled={startingPlayback}
                onClick={() => void queueAll()}
              >
                Add to Queue
              </Button>
            )}
            <a
              href={`/api/v1/music/playlists/${encodeURIComponent(playlist.slug)}/export?format=m3u`}
              className={mx.pill}
              style={{
                textDecoration: "none",
                minHeight: "var(--control-height)",
              }}
            >
              Export M3U8
            </a>
            <a
              href={`/api/v1/music/playlists/${encodeURIComponent(playlist.slug)}/export?format=xspf`}
              className={mx.pill}
              style={{
                textDecoration: "none",
                minHeight: "var(--control-height)",
              }}
            >
              Export XSPF
            </a>
          </div>
        </div>

        {playError && (
          <div className={mx.statusToast} role="alert">
            {playError}
          </div>
        )}
      </section>

      {playlist.tracks.length === 0 ? (
        <p className={mx.itemCardSub}>This playlist has no tracks yet.</p>
      ) : (
        <div className={mx.trackTable} role="list">
          {playlist.tracks.map((track, idx) => {
            const isActive = isActivePlaybackSubject(
              playbackState,
              "track",
              track.id,
            );
            const isPlaying = isActive && playbackState.status === "playing";
            return (
              <div
                key={track.playlistEntryId ?? `${track.id}-${idx}`}
                role="listitem"
                className={`${mx.trackRow} ${isActive ? mx.trackRowActive : ""}`}
              >
                <span className={mx.trackNum}>{idx + 1}</span>
                <div className={mx.trackInfo}>
                  <span className={mx.trackTitle}>{track.title}</span>
                  <span className={mx.trackSub}>
                    {track.artists.join(", ")}
                    {track.albumTitle ? (
                      <>
                        {" · "}
                        <Link
                          to={albumPath(track.albumSlug)}
                          style={{ color: "inherit" }}
                        >
                          {track.albumTitle}
                        </Link>
                      </>
                    ) : null}
                  </span>
                </div>
                <span className={mx.trackDuration}>
                  {formatDuration(track.durationSeconds)}
                </span>
                <div className={mx.trackActions}>
                  <Button
                    type="button"
                    variant="subtle"
                    size="sm"
                    iconOnly
                    aria-label={`Play ${track.title}`}
                    disabled={!track.representationId}
                    onClick={() => void handlePlayTrack(track)}
                  >
                    <Icon
                      icon={isPlaying ? UiPauseIcon : UiPlayIcon}
                      size="sm"
                    />
                  </Button>
                  <Button
                    type="button"
                    variant="subtle"
                    size="sm"
                    disabled={busy || idx === 0 || !track.playlistEntryId}
                    aria-label={`Move ${track.title} up`}
                    title="Move up"
                    onClick={() => void moveEntry(idx, -1)}
                  >
                    ↑
                  </Button>
                  <Button
                    type="button"
                    variant="subtle"
                    size="sm"
                    disabled={
                      busy ||
                      idx === playlist.tracks.length - 1 ||
                      !track.playlistEntryId
                    }
                    aria-label={`Move ${track.title} down`}
                    title="Move down"
                    onClick={() => void moveEntry(idx, 1)}
                  >
                    ↓
                  </Button>
                  <Button
                    type="button"
                    variant="subtle"
                    size="sm"
                    iconOnly
                    aria-label={`Remove ${track.title} from playlist`}
                    disabled={busy}
                    onClick={() => void removeEntry(track)}
                  >
                    <Icon icon={UiTrashIcon} size="sm" />
                  </Button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
