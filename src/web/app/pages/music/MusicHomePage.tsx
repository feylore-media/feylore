import { useEffect, useState } from "react";
import { Link } from "react-router";
import { useTranslation } from "react-i18next";
import type {
  AlbumListItem,
  PlaylistPublic,
  TrackListItem,
} from "@shared/music";
import type { PlaybackManifest } from "@shared/playback";
import { useAuth } from "../../auth-context";
import { api } from "../../api";
import { fetchAlbums } from "../../../hooks/music/useAlbumsQuery";
import { usePlaylists } from "../../../hooks/music/usePlaylists";
import {
  isActivePlaybackSubject,
  usePlayback,
} from "../../../playback/context/PlaybackContext";
import { AlbumCard } from "../../../components/music/AlbumCard";
import { AlbumGridSkeleton } from "../../../components/music/AlbumGrid";
import { ShelfRow } from "../../../components/home/ShelfRow";
import { Button, ButtonLink } from "../../../components/primitives";
import { Icon } from "../../../components/icons/Icon";
import { UiPauseIcon, UiPlayIcon } from "../../../components/icons/ui-icons";
import { EmptyState } from "../../../components/states";
import { SavedMusicQueue } from "./SavedMusicQueue";
import { albumPath, playlistPath } from "../../../routes/paths";
import mx from "../../../components/music/music-experience.module.css";

interface RecentHistoryEntry {
  id: string;
  trackId: string | null;
  albumId: string | null;
  trackTitle: string | null;
  albumTitle: string | null;
  albumSlug: string | null;
  playedAt: string;
  source: string;
}

function formatDuration(seconds: number | null | undefined): string {
  if (!seconds || seconds <= 0) return "—";
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  return `${m}:${String(s).padStart(2, "0")}`;
}

export function MusicHomePage() {
  const { user } = useAuth();
  const { t } = useTranslation("music");
  const { playManifest, state: playbackState, pause, resume } = usePlayback();
  const { playlists } = usePlaylists(Boolean(user));

  const [recentAlbums, setRecentAlbums] = useState<AlbumListItem[]>([]);
  const [favoriteAlbums, setFavoriteAlbums] = useState<AlbumListItem[]>([]);
  const [favoriteTracks, setFavoriteTracks] = useState<TrackListItem[]>([]);
  const [recentHistory, setRecentHistory] = useState<RecentHistoryEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [radioBusy, setRadioBusy] = useState<string | null>(null);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    Promise.all([
      fetchAlbums({
        view: "recent",
        groupByReleaseGroup: true,
        limit: 12,
      }).catch(() => []),
      fetchAlbums({
        favorite: true,
        groupByReleaseGroup: true,
        limit: 12,
      }).catch(() => []),
      api<{ data: TrackListItem[] }>("/music/tracks?favorite=true&limit=6")
        .then((r) => r.data ?? [])
        .catch(() => []),
      api<{ data: RecentHistoryEntry[] }>("/music/listening-history?limit=6")
        .then((r) => r.data ?? [])
        .catch(() => []),
    ])
      .then(([recent, favs, favTracks, history]) => {
        if (!active) return;
        setRecentAlbums(recent);
        setFavoriteAlbums(favs);
        setFavoriteTracks(favTracks);
        setRecentHistory(history);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  async function startRadio(
    seedType: "discovery" | "favorites" | "recent",
    label: string,
  ) {
    setRadioBusy(seedType);
    setStatusMsg(null);
    try {
      const res = await api<{ data: TrackListItem[] }>(
        `/music/radio?seedType=${seedType}&limit=20`,
      );
      const playable = (res.data ?? []).filter((tr) => tr.representationId);
      if (playable.length === 0) {
        setStatusMsg(`No playable tracks available yet for ${label}.`);
        return;
      }
      for (let i = 0; i < playable.length; i++) {
        const tr = playable[i]!;
        const mf = await api<{ data: PlaybackManifest }>(
          `/representations/${tr.representationId}/playback`,
        );
        await playManifest(
          { ...mf.data, sessionMode: "persistent" },
          i > 0 ? { append: true } : undefined,
        );
      }
      setStatusMsg(`Queued ${playable.length} tracks for ${label}.`);
    } catch (err) {
      setStatusMsg(err instanceof Error ? err.message : "Failed to start mix");
    } finally {
      setRadioBusy(null);
    }
  }

  async function playTrack(track: TrackListItem) {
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
    const mf = await api<{ data: PlaybackManifest }>(
      `/representations/${track.representationId}/playback`,
    );
    await playManifest({ ...mf.data, sessionMode: "persistent" });
  }

  if (loading) {
    return (
      <div className={mx.page}>
        <AlbumGridSkeleton count={6} />
      </div>
    );
  }

  const hasAny =
    recentAlbums.length > 0 ||
    favoriteAlbums.length > 0 ||
    favoriteTracks.length > 0 ||
    playlists.length > 0;

  if (!hasAny) {
    return (
      <EmptyState
        title="Your Music library is empty"
        detail={t("homeOverview")}
        action={
          <ButtonLink to="/music/albums" variant="primary">
            {t("browseAlbums")}
          </ButtonLink>
        }
      />
    );
  }

  return (
    <div className={mx.page}>
      {user && <SavedMusicQueue key={user.id} userId={user.id} />}

      <section className={mx.section} aria-label="Library mixes">
        <div className={mx.sectionHeader}>
          <h2 className={mx.sectionTitle}>Instant Library Mixes</h2>
          {statusMsg && (
            <span className={mx.itemCardSub} role="status">
              {statusMsg}
            </span>
          )}
        </div>
        <div className={mx.mixGrid}>
          <div className={`${mx.mixCard} ${mx.mixCardDiscovery}`}>
            <div>
              <span className={mx.mixKicker}>Explore</span>
              <h3 className={mx.mixTitle}>Discovery Mix</h3>
              <p className={mx.mixDesc}>
                Unplayed and under-explored tracks from your collection.
              </p>
            </div>
            <div>
              <Button
                type="button"
                variant="primary"
                size="sm"
                disabled={radioBusy !== null}
                onClick={() => void startRadio("discovery", "Discovery Mix")}
              >
                <Icon icon={UiPlayIcon} size="sm" />
                <span>
                  {radioBusy === "discovery" ? "Loading…" : "Play Mix"}
                </span>
              </Button>
            </div>
          </div>

          <div className={`${mx.mixCard} ${mx.mixCardFavorites}`}>
            <div>
              <span className={mx.mixKicker}>Loved</span>
              <h3 className={mx.mixTitle}>Favorites Radio</h3>
              <p className={mx.mixDesc}>
                Shuffled station built from your favorited tracks.
              </p>
            </div>
            <div>
              <Button
                type="button"
                size="sm"
                disabled={radioBusy !== null}
                onClick={() => void startRadio("favorites", "Favorites Radio")}
              >
                <Icon icon={UiPlayIcon} size="sm" />
                <span>
                  {radioBusy === "favorites" ? "Loading…" : "Play Favorites"}
                </span>
              </Button>
            </div>
          </div>

          <div className={`${mx.mixCard} ${mx.mixCardRecent}`}>
            <div>
              <span className={mx.mixKicker}>Fresh</span>
              <h3 className={mx.mixTitle}>Recent Additions</h3>
              <p className={mx.mixDesc}>
                Shuffle through the latest arrivals in your library.
              </p>
            </div>
            <div>
              <Button
                type="button"
                size="sm"
                disabled={radioBusy !== null}
                onClick={() => void startRadio("recent", "Recent Additions")}
              >
                <Icon icon={UiPlayIcon} size="sm" />
                <span>
                  {radioBusy === "recent" ? "Loading…" : "Shuffle Library"}
                </span>
              </Button>
            </div>
          </div>
        </div>
      </section>

      {recentHistory.length > 0 && (
        <section className={mx.section} aria-label="Recently played">
          <div className={mx.sectionHeader}>
            <h2 className={mx.sectionTitle}>Recently Played</h2>
            <Link to="/music/history" className={mx.breadcrumbLink}>
              Full history
            </Link>
          </div>
          <div className={mx.cardList}>
            {recentHistory.slice(0, 4).map((ev) => (
              <div key={ev.id} className={mx.itemCard}>
                <div className={mx.itemCardMain}>
                  <span className={mx.itemCardTitle}>
                    {ev.trackTitle ?? ev.albumTitle ?? "Listening session"}
                  </span>
                  <span className={mx.itemCardSub}>
                    {ev.albumTitle && ev.trackTitle
                      ? `${ev.albumTitle} · `
                      : ""}
                    {ev.source !== "web" ? `${ev.source} · ` : ""}
                    {new Date(ev.playedAt).toLocaleDateString()}
                  </span>
                </div>
                {ev.albumSlug && (
                  <ButtonLink
                    to={albumPath(ev.albumSlug)}
                    size="sm"
                    variant="subtle"
                  >
                    Album
                  </ButtonLink>
                )}
              </div>
            ))}
          </div>
        </section>
      )}

      {recentAlbums.length > 0 && (
        <ShelfRow
          title={t("recent")}
          seeAllHref="/music/albums?view=recent"
          seeAllLabel={t("seeAll")}
        >
          {recentAlbums.map((album) => (
            <AlbumCard key={album.id} album={album} />
          ))}
        </ShelfRow>
      )}

      {favoriteTracks.length > 0 && (
        <section className={mx.section} aria-label="Favorite tracks">
          <div className={mx.sectionHeader}>
            <h2 className={mx.sectionTitle}>Favorite Tracks</h2>
            <Link to="/music/tracks" className={mx.breadcrumbLink}>
              Browse all tracks
            </Link>
          </div>
          <ol className={mx.trackList}>
            {favoriteTracks.map((tr, i) => {
              const isPlaying =
                isActivePlaybackSubject(playbackState, "track", tr.id) &&
                playbackState.status === "playing";
              return (
                <li
                  key={tr.id}
                  className={`${mx.trackRow} ${isPlaying ? mx.trackRowActive : ""}`}
                >
                  <span className={mx.trackNum}>{i + 1}</span>
                  <div className={mx.trackMain}>
                    <span className={mx.trackTitle}>{tr.title}</span>
                    <span className={mx.trackSub}>
                      {tr.artists.join(", ")} ·{" "}
                      <Link to={albumPath(tr.albumSlug)}>{tr.albumTitle}</Link>
                    </span>
                  </div>
                  <span className={mx.trackDuration}>
                    {formatDuration(tr.durationSeconds)}
                  </span>
                  {tr.representationId && (
                    <Button
                      type="button"
                      iconOnly
                      size="sm"
                      aria-label={
                        isPlaying ? `Pause ${tr.title}` : `Play ${tr.title}`
                      }
                      onClick={() => void playTrack(tr)}
                    >
                      <Icon
                        icon={isPlaying ? UiPauseIcon : UiPlayIcon}
                        size="sm"
                      />
                    </Button>
                  )}
                </li>
              );
            })}
          </ol>
        </section>
      )}

      {favoriteAlbums.length > 0 && (
        <ShelfRow
          title="Favorite Albums"
          seeAllHref="/music/albums?favorite=true"
          seeAllLabel={t("seeAll")}
        >
          {favoriteAlbums.map((album) => (
            <AlbumCard key={album.id} album={album} />
          ))}
        </ShelfRow>
      )}

      {playlists.length > 0 && (
        <section className={mx.section}>
          <div className={mx.sectionHeader}>
            <h2 className={mx.sectionTitle}>{t("playlists")}</h2>
            <Link to="/music/playlists" className={mx.breadcrumbLink}>
              {t("seeAll")}
            </Link>
          </div>
          <div className={mx.cardList}>
            {playlists.slice(0, 6).map((pl: PlaylistPublic) => (
              <Link
                key={pl.id}
                to={playlistPath(pl.slug)}
                className={mx.itemCard}
                style={{ textDecoration: "none" }}
              >
                <div className={mx.itemCardMain}>
                  <span className={mx.itemCardTitle}>{pl.name}</span>
                  <span className={mx.itemCardSub}>
                    {pl.trackCount} {pl.trackCount === 1 ? "track" : "tracks"}
                  </span>
                </div>
                <span className={mx.pill}>Open</span>
              </Link>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
