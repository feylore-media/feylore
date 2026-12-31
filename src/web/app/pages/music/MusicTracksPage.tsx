import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router";
import type { TrackListItem } from "@shared/music";
import type { PlaybackManifest } from "@shared/playback";
import { useAccountApi } from "../../useAccountApi";
import {
  isActivePlaybackSubject,
  usePlayback,
} from "../../../playback/context/PlaybackContext";
import {
  Button,
  ButtonLink,
  Input,
  Select,
} from "../../../components/primitives";
import { Icon } from "../../../components/icons/Icon";
import {
  UiHeartFilledIcon,
  UiHeartIcon,
  UiPauseIcon,
  UiPlayIcon,
  UiQueueIcon,
} from "../../../components/icons/ui-icons";
import { LoadingState } from "../../../components/states";
import { albumPath } from "../../../routes/paths";
import mx from "../../../components/music/music-experience.module.css";

function formatDuration(seconds: number | null | undefined): string {
  if (!seconds || seconds <= 0) return "—";
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  return `${m}:${String(s).padStart(2, "0")}`;
}

export function MusicTracksPage() {
  const api = useAccountApi();
  const { playManifest, state: playbackState, pause, resume } = usePlayback();

  const [tracks, setTracks] = useState<TrackListItem[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [q, setQ] = useState("");
  const [sort, setSort] = useState<
    "title" | "artist" | "album" | "duration" | "addedAt"
  >("title");
  const [favoriteOnly, setFavoriteOnly] = useState(false);
  const [losslessOnly, setLosslessOnly] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [favOverrides, setFavOverrides] = useState<Record<string, boolean>>({});

  const loadTracks = useCallback(async () => {
    setLoading(true);
    try {
      const params = new URLSearchParams();
      if (q.trim()) params.set("q", q.trim());
      params.set("sort", sort);
      if (favoriteOnly) params.set("favorite", "true");
      if (losslessOnly) params.set("lossless", "true");
      params.set("limit", "100");
      const res = await api<{
        data: TrackListItem[];
        meta?: { total: number };
      }>(`/music/tracks?${params.toString()}`);
      setTracks(res.data ?? []);
      setTotal(res.meta?.total ?? res.data?.length ?? 0);
    } finally {
      setLoading(false);
    }
  }, [api, q, sort, favoriteOnly, losslessOnly]);

  useEffect(() => {
    const timer = setTimeout(() => {
      void loadTracks();
    }, 180);
    return () => clearTimeout(timer);
  }, [loadTracks]);

  async function playTrack(track: TrackListItem, append = false) {
    if (!track.representationId) return;
    if (
      !append &&
      isActivePlaybackSubject(playbackState, "track", track.id) &&
      playbackState.status === "playing"
    ) {
      pause();
      return;
    }
    if (
      !append &&
      isActivePlaybackSubject(playbackState, "track", track.id) &&
      playbackState.status === "paused"
    ) {
      resume();
      return;
    }
    const res = await api<{ data: PlaybackManifest }>(
      `/representations/${track.representationId}/playback`,
    );
    await playManifest(
      { ...res.data, sessionMode: "persistent" },
      append ? { append: true } : undefined,
    );
    if (append) setStatusMsg(`Added "${track.title}" to queue.`);
  }

  async function playFilteredQueue() {
    const playable = tracks.filter((t) => t.representationId).slice(0, 50);
    for (let i = 0; i < playable.length; i++) {
      await playTrack(playable[i]!, i > 0);
    }
  }

  async function toggleFavorite(track: TrackListItem) {
    const cur = favOverrides[track.id] ?? Boolean(track.favorite);
    const next = !cur;
    setFavOverrides((prev) => ({ ...prev, [track.id]: next }));
    try {
      await api(`/music/tracks/${track.id}/favorite`, {
        method: "PUT",
        body: JSON.stringify({ favorite: next }),
      });
    } catch {
      setFavOverrides((prev) => ({ ...prev, [track.id]: cur }));
    }
  }

  return (
    <div className={mx.page}>
      <div className={mx.sectionHeader}>
        <h1 className={mx.sectionTitle}>Tracks ({total})</h1>
        <div className={mx.trackActions}>
          <Button
            type="button"
            variant="primary"
            size="sm"
            disabled={tracks.every((t) => !t.representationId)}
            onClick={() => void playFilteredQueue()}
          >
            Play all
          </Button>
          <ButtonLink to="/shelves" size="sm">
            Smart Shelves
          </ButtonLink>
        </div>
      </div>

      <div className={mx.inlineForm}>
        <Input
          aria-label="Search tracks"
          placeholder="Search tracks, artists, albums…"
          value={q}
          onChange={(e) => setQ(e.target.value)}
        />
        <Select
          aria-label="Sort tracks"
          value={sort}
          onChange={(e) => setSort(e.target.value as typeof sort)}
        >
          <option value="title">Title</option>
          <option value="artist">Artist</option>
          <option value="album">Album</option>
          <option value="duration">Duration</option>
          <option value="addedAt">Recently added</option>
        </Select>
        <Button
          type="button"
          size="sm"
          variant={favoriteOnly ? "primary" : "default"}
          aria-pressed={favoriteOnly}
          onClick={() => setFavoriteOnly((v) => !v)}
        >
          Favorites
        </Button>
        <Button
          type="button"
          size="sm"
          variant={losslessOnly ? "primary" : "default"}
          aria-pressed={losslessOnly}
          onClick={() => setLosslessOnly((v) => !v)}
        >
          Lossless
        </Button>
      </div>

      {statusMsg && (
        <div className={mx.statusToast} role="status">
          {statusMsg}
        </div>
      )}

      {loading ? (
        <LoadingState />
      ) : tracks.length === 0 ? (
        <p className={mx.itemCardSub}>No tracks match your current filters.</p>
      ) : (
        <ol className={mx.trackList}>
          {tracks.map((track, idx) => {
            const isPlaying =
              isActivePlaybackSubject(playbackState, "track", track.id) &&
              playbackState.status === "playing";
            const isFav = favOverrides[track.id] ?? Boolean(track.favorite);
            return (
              <li
                key={track.id}
                className={`${mx.trackRow} ${isPlaying ? mx.trackRowActive : ""}`}
              >
                <span className={mx.trackNum}>{idx + 1}</span>
                <div className={mx.trackMain}>
                  <span className={mx.trackTitle}>{track.title}</span>
                  <span className={mx.trackSub}>
                    {track.artists.join(", ")}
                    {" · "}
                    <Link to={albumPath(track.albumSlug)}>
                      {track.albumTitle}
                    </Link>
                  </span>
                </div>
                <span className={mx.trackDuration}>
                  {formatDuration(track.durationSeconds)}
                </span>
                <div className={mx.trackActions}>
                  {track.representationId && (
                    <>
                      <Button
                        type="button"
                        iconOnly
                        size="sm"
                        aria-label={
                          isPlaying
                            ? `Pause ${track.title}`
                            : `Play ${track.title}`
                        }
                        onClick={() => void playTrack(track, false)}
                      >
                        <Icon
                          icon={isPlaying ? UiPauseIcon : UiPlayIcon}
                          size="sm"
                        />
                      </Button>
                      <Button
                        type="button"
                        iconOnly
                        size="sm"
                        aria-label={`Add ${track.title} to queue`}
                        title="Add to queue"
                        onClick={() => void playTrack(track, true)}
                      >
                        <Icon icon={UiQueueIcon} size="sm" />
                      </Button>
                    </>
                  )}
                  <Button
                    type="button"
                    iconOnly
                    size="sm"
                    aria-label={
                      isFav
                        ? `Unfavorite ${track.title}`
                        : `Favorite ${track.title}`
                    }
                    aria-pressed={isFav}
                    onClick={() => void toggleFavorite(track)}
                  >
                    <Icon
                      icon={isFav ? UiHeartFilledIcon : UiHeartIcon}
                      size="sm"
                    />
                  </Button>
                </div>
              </li>
            );
          })}
        </ol>
      )}
    </div>
  );
}
