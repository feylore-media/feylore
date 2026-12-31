import { useMemo, useState } from "react";
import { Link, useParams } from "react-router";
import { useTranslation } from "react-i18next";
import type { AlbumListItem, TrackListItem } from "@shared/music";
import type { PlaybackManifest } from "@shared/playback";
import { useAccountApi } from "../../useAccountApi";
import { useArtistDetail } from "../../../hooks/music/useArtistsQuery";
import { AlbumCard } from "../../../components/music/AlbumCard";
import { AlbumCover } from "../../../components/music/AlbumCover";
import { WorkShelfDiscovery } from "../../../components/work-detail/WorkShelfDiscovery";
import {
  isActivePlaybackSubject,
  usePlayback,
} from "../../../playback/context/PlaybackContext";
import { Button } from "../../../components/primitives";
import { Icon } from "../../../components/icons/Icon";
import {
  UiHeartFilledIcon,
  UiHeartIcon,
  UiPauseIcon,
  UiPlayIcon,
  UiQueueIcon,
} from "../../../components/icons/ui-icons";
import { LoadingState } from "../../../components/states";
import { albumPath, artistPath } from "../../../routes/paths";
import mx from "../../../components/music/music-experience.module.css";

interface DiscographySection {
  key: string;
  label: string;
  albums: AlbumListItem[];
}

function collapseReleaseGroups(albums: AlbumListItem[]): AlbumListItem[] {
  const groups = new Map<string, AlbumListItem[]>();
  for (const a of albums) {
    const key = a.releaseGroupId ?? `single:${a.id}`;
    const list = groups.get(key) ?? [];
    list.push(a);
    groups.set(key, list);
  }
  const result: AlbumListItem[] = [];
  for (const group of groups.values()) {
    group.sort((a, b) => {
      if (b.trackCount !== a.trackCount) return b.trackCount - a.trackCount;
      const covDiff = (b.coverFileId ? 1 : 0) - (a.coverFileId ? 1 : 0);
      if (covDiff !== 0) return covDiff;
      return (a.releaseDate ?? "9999").localeCompare(b.releaseDate ?? "9999");
    });
    const rep = group[0]!;
    result.push({ ...rep, editionCount: group.length });
  }
  result.sort((a, b) => {
    const d = (b.releaseDate ?? "").localeCompare(a.releaseDate ?? "");
    return d !== 0 ? d : a.title.localeCompare(b.title);
  });
  return result;
}

function groupDiscography(albums: AlbumListItem[]): DiscographySection[] {
  const studio: AlbumListItem[] = [];
  const eps: AlbumListItem[] = [];
  const singles: AlbumListItem[] = [];
  const liveAndComp: AlbumListItem[] = [];

  for (const a of albums) {
    const sec = new Set((a.secondaryTypes ?? []).map((s) => s.toLowerCase()));
    const type = (a.releaseType ?? "album").toLowerCase();
    if (
      a.isCompilation ||
      sec.has("compilation") ||
      sec.has("live") ||
      sec.has("remix")
    ) {
      liveAndComp.push(a);
    } else if (type === "ep") {
      eps.push(a);
    } else if (type === "single") {
      singles.push(a);
    } else {
      studio.push(a);
    }
  }

  return [
    { key: "albums", label: "Albums", albums: studio },
    { key: "eps", label: "EPs", albums: eps },
    { key: "singles", label: "Singles", albums: singles },
    { key: "live", label: "Live & Compilations", albums: liveAndComp },
  ].filter((s) => s.albums.length > 0);
}

function formatDuration(seconds: number | null | undefined): string {
  if (!seconds || seconds <= 0) return "—";
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  return `${m}:${String(s).padStart(2, "0")}`;
}

export function ArtistDetailPage() {
  const api = useAccountApi();
  const { t } = useTranslation("music");
  const { slug } = useParams<{ slug: string }>();
  const { artist, loading, error } = useArtistDetail(slug);
  const { playManifest, state: playbackState, pause, resume } = usePlayback();

  const [radioBusy, setRadioBusy] = useState(false);
  const [showAllPressings, setShowAllPressings] = useState(false);
  const [favOverrides, setFavOverrides] = useState<Record<string, boolean>>({});

  const visibleAlbums = useMemo(() => {
    if (!artist) return [];
    return showAllPressings
      ? artist.albums
      : collapseReleaseGroups(artist.albums);
  }, [artist, showAllPressings]);

  const hasMultipleEditions = useMemo(() => {
    if (!artist) return false;
    return collapseReleaseGroups(artist.albums).length < artist.albums.length;
  }, [artist]);

  const sections = useMemo(
    () => groupDiscography(visibleAlbums),
    [visibleAlbums],
  );

  async function playArtistRadio() {
    if (!artist) return;
    setRadioBusy(true);
    try {
      const res = await api<{ data: TrackListItem[] }>(
        `/music/radio?seedType=artist&seed=${encodeURIComponent(artist.slug)}&limit=25`,
      );
      const playable = (res.data ?? []).filter((tr) => tr.representationId);
      for (let i = 0; i < playable.length; i++) {
        const mf = await api<{ data: PlaybackManifest }>(
          `/representations/${playable[i]!.representationId}/playback`,
        );
        await playManifest(
          { ...mf.data, sessionMode: "persistent" },
          i > 0 ? { append: true } : undefined,
        );
      }
    } finally {
      setRadioBusy(false);
    }
  }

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
    const mf = await api<{ data: PlaybackManifest }>(
      `/representations/${track.representationId}/playback`,
    );
    await playManifest(
      { ...mf.data, sessionMode: "persistent" },
      append ? { append: true } : undefined,
    );
  }

  async function toggleTrackFav(track: TrackListItem) {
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

  if (loading) return <LoadingState />;
  if (error || !artist) {
    return <p className={mx.itemCardSub}>{error ?? t("loadError")}</p>;
  }

  const activeYears = artist.beginYear
    ? `${artist.beginYear}–${artist.endYear ?? "present"}`
    : null;
  const heroArtFileId =
    artist.coverFileId ??
    artist.albums.find((a) => a.coverFileId)?.coverFileId ??
    null;
  const topTracks = artist.topTracks ?? [];
  const relatedArtists = artist.relatedArtists ?? [];

  return (
    <div className={mx.page}>
      <section className={mx.heroCard} aria-label={artist.name}>
        <div className={mx.breadcrumbRow}>
          <Link to="/music/artists" className={mx.breadcrumbLink}>
            ← {t("artists")}
          </Link>
        </div>

        <div className={mx.heroGrid}>
          {heroArtFileId && (
            <div className={mx.artworkBox}>
              <AlbumCover coverFileId={heroArtFileId} title={artist.name} />
            </div>
          )}

          <div className={mx.heroMeta}>
            <div className={mx.badgeRow}>
              {artist.artistType && (
                <span className={`${mx.pill} ${mx.pillAccent}`}>
                  {artist.artistType.toUpperCase()}
                </span>
              )}
              {artist.country && (
                <span className={mx.pill}>{artist.country}</span>
              )}
              {activeYears && <span className={mx.pill}>{activeYears}</span>}
            </div>

            <h1 className={mx.title}>{artist.name}</h1>

            {artist.bio && <p className={mx.artistLine}>{artist.bio}</p>}

            <div className={mx.factStrip}>
              <span className={mx.factItem}>
                {visibleAlbums.length}{" "}
                {visibleAlbums.length === 1 ? "release" : "releases"}
              </span>
              {hasMultipleEditions && !showAllPressings && (
                <span className={mx.factItem}>
                  {artist.albums.length} total pressings
                </span>
              )}
            </div>
          </div>

          <div className={mx.actionBar}>
            <Button
              type="button"
              variant="primary"
              disabled={radioBusy || artist.albums.length === 0}
              onClick={() => void playArtistRadio()}
            >
              <Icon icon={UiPlayIcon} size="sm" />
              <span>{radioBusy ? "Loading…" : "Play Artist Radio"}</span>
            </Button>
            {hasMultipleEditions && (
              <Button
                type="button"
                variant={showAllPressings ? "primary" : "subtle"}
                aria-pressed={showAllPressings}
                onClick={() => setShowAllPressings((v) => !v)}
              >
                {showAllPressings ? "Group editions" : "Show all pressings"}
              </Button>
            )}
          </div>
        </div>
      </section>

      {topTracks.length > 0 && (
        <section className={mx.section} aria-label="Popular tracks in library">
          <div className={mx.sectionHeader}>
            <h2 className={mx.sectionTitle}>Popular in Your Library</h2>
          </div>
          <ol className={mx.trackList}>
            {topTracks.slice(0, 6).map((tr, i) => {
              const isPlaying =
                isActivePlaybackSubject(playbackState, "track", tr.id) &&
                playbackState.status === "playing";
              const isFav = favOverrides[tr.id] ?? Boolean(tr.favorite);
              return (
                <li
                  key={tr.id}
                  className={`${mx.trackRow} ${isPlaying ? mx.trackRowActive : ""}`}
                >
                  <span className={mx.trackNum}>{i + 1}</span>
                  <div className={mx.trackMain}>
                    <span className={mx.trackTitle}>{tr.title}</span>
                    <span className={mx.trackSub}>
                      <Link to={albumPath(tr.albumSlug)}>{tr.albumTitle}</Link>
                      {tr.playCount && tr.playCount > 0
                        ? ` · ${tr.playCount} play${tr.playCount === 1 ? "" : "s"}`
                        : ""}
                    </span>
                  </div>
                  <span className={mx.trackDuration}>
                    {formatDuration(tr.durationSeconds)}
                  </span>
                  <div className={mx.trackActions}>
                    {tr.representationId && (
                      <>
                        <Button
                          type="button"
                          iconOnly
                          size="sm"
                          aria-label={
                            isPlaying ? `Pause ${tr.title}` : `Play ${tr.title}`
                          }
                          onClick={() => void playTrack(tr, false)}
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
                          aria-label={`Add ${tr.title} to queue`}
                          onClick={() => void playTrack(tr, true)}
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
                          ? `Unfavorite ${tr.title}`
                          : `Favorite ${tr.title}`
                      }
                      aria-pressed={isFav}
                      onClick={() => void toggleTrackFav(tr)}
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
        </section>
      )}

      <WorkShelfDiscovery subjectType="artist" subjectId={artist.id} />

      {sections.length === 0 ? (
        <p className={mx.itemCardSub}>{t("noAlbums")}</p>
      ) : (
        sections.map((section) => (
          <section key={section.key} className={mx.section}>
            <div className={mx.sectionHeader}>
              <h2 className={mx.sectionTitle}>
                {section.label} ({section.albums.length})
              </h2>
            </div>
            <div className={mx.albumRow}>
              {section.albums.map((album) => (
                <AlbumCard
                  key={album.id}
                  album={album}
                  showEditionLabel={showAllPressings}
                />
              ))}
            </div>
          </section>
        ))
      )}

      {relatedArtists.length > 0 && (
        <section className={mx.section} aria-label="Related artists">
          <div className={mx.sectionHeader}>
            <h2 className={mx.sectionTitle}>Related Artists in Your Library</h2>
          </div>
          <div className={mx.badgeRow}>
            {relatedArtists.map((rel) => (
              <Link
                key={rel.id}
                to={artistPath(rel.slug)}
                className={mx.pill}
                style={{ textDecoration: "none", padding: "6px 12px" }}
              >
                {rel.name}
              </Link>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
