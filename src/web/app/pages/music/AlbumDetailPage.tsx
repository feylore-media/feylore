import { useCallback, useEffect, useMemo, useState } from "react";
import { Link, useParams } from "react-router";
import { useTranslation } from "react-i18next";
import { useQueryClient } from "@tanstack/react-query";
import type { PlaybackManifest } from "@shared/playback";
import type { TrackListItem } from "@shared/music";
import {
  MUSIC_PHYSICAL_FORMATS,
  type MusicPhysicalCopyPublic,
} from "@shared/music-domain";
import { PERMISSIONS } from "@shared/permissions";
import { useAccountApi } from "../../useAccountApi";
import { useAuth, usePermission } from "../../auth-context";
import { useAlbumDetail } from "../../../hooks/music/useAlbumDetail";
import { accountQueryScope } from "../../../query/query-keys";
import { AlbumCover } from "../../../components/music/AlbumCover";
import { WorkShelfDiscovery } from "../../../components/work-detail/WorkShelfDiscovery";
import { SubjectRatingControl } from "../../../components/ratings/SubjectRatingControl";
import { ItemTags } from "../ItemTags";
import { ManualProgressControl } from "../../../components/journal/ManualProgressControl";
import { WorkJournalSection } from "../../../components/journal/WorkJournalSection";
import { WorkSocialContextSection } from "../../../components/social/WorkSocialContextSection";
import { Button, Input, Select } from "../../../components/primitives";
import { Icon } from "../../../components/icons/Icon";
import {
  UiHeartFilledIcon,
  UiHeartIcon,
  UiNotesIcon,
  UiPauseIcon,
  UiPlayIcon,
  UiQueueIcon,
} from "../../../components/icons/ui-icons";
import { LoadingState } from "../../../components/states";
import {
  isActivePlaybackSubject,
  usePlayback,
} from "../../../playback/context/PlaybackContext";
import { albumPath, artistPath } from "../../../routes/paths";
import mx from "../../../components/music/music-experience.module.css";

type AlbumTab = "tracks" | "pressings" | "physical" | "about";

function formatDuration(seconds: number | null | undefined): string {
  if (!seconds || seconds <= 0) return "—";
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  return `${m}:${String(s).padStart(2, "0")}`;
}

function formatTotalRuntime(tracks: TrackListItem[]): string | null {
  const total = tracks.reduce((sum, t) => sum + (t.durationSeconds ?? 0), 0);
  if (total <= 0) return null;
  if (total < 60) return formatDuration(total);
  const h = Math.floor(total / 3600);
  const m = Math.round((total % 3600) / 60);
  return h > 0 ? `${h}h ${m}m` : `${m} min`;
}

const PHYSICAL_FORMAT_LABELS: Record<string, string> = {
  vinyl_12: '12" Vinyl',
  vinyl_10: '10" Vinyl',
  vinyl_7: '7" Vinyl',
  cd: "CD",
  sacd: "SACD",
  cassette: "Cassette",
  minidisc: "MiniDisc",
  box_set: "Box Set",
};

function formatPhysicalFormat(fmt: string | null | undefined): string {
  if (!fmt) return "Physical Copy";
  return PHYSICAL_FORMAT_LABELS[fmt] ?? fmt.replace(/_/g, " ").toUpperCase();
}

function formatYear(date: string | null | undefined): string | null {
  if (!date) return null;
  const y = date.slice(0, 4);
  return /^\d{4}$/.test(y) ? y : date;
}

function formatTechSpec(track: TrackListItem | undefined): string | null {
  if (!track) return null;
  const parts: string[] = [];
  if (track.codec) parts.push(track.codec.toUpperCase());
  if (track.bitDepth && track.sampleRate) {
    parts.push(
      `${track.bitDepth}-bit / ${(track.sampleRate / 1000).toFixed(1).replace(/\.0$/, "")} kHz`,
    );
  } else if (track.bitrateKbps) {
    parts.push(`${track.bitrateKbps} kbps`);
  }
  return parts.length > 0 ? parts.join(" · ") : null;
}

export function AlbumDetailPage() {
  const api = useAccountApi();
  const { t } = useTranslation("music");
  const { slug } = useParams<{ slug: string }>();
  const canManagePhysical = usePermission(PERMISSIONS.MEDIA_PHYSICAL_MANAGE);
  const canEdit = usePermission(PERMISSIONS.MUSIC_WRITE);
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const { album, loading, error, updateUserState, reload } =
    useAlbumDetail(slug);
  const { playManifest, state: playbackState, pause, resume } = usePlayback();

  const [activeTab, setActiveTab] = useState<AlbumTab>("tracks");
  const [startingPlayback, setStartingPlayback] = useState(false);
  const [playError, setPlayError] = useState<string | null>(null);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [savingFav, setSavingFav] = useState(false);

  // Track favorites optimistic map
  const [trackFavOverrides, setTrackFavOverrides] = useState<
    Record<string, boolean>
  >({});

  // Lyrics drawer state
  const [lyricsTrack, setLyricsTrack] = useState<TrackListItem | null>(null);
  const [lyricsText, setLyricsText] = useState<string | null>(null);
  const [lyricsLoading, setLyricsLoading] = useState(false);

  // Physical copies
  const [physicalCopies, setPhysicalCopies] = useState<
    MusicPhysicalCopyPublic[]
  >([]);
  const [showAddPhysical, setShowAddPhysical] = useState(false);
  const [physFormat, setPhysFormat] = useState("vinyl_12");
  const [physEdition, setPhysEdition] = useState("");
  const [physCatalog, setPhysCatalog] = useState("");
  const [physColor, setPhysColor] = useState("");
  const [physLocation, setPhysLocation] = useState("");

  const loadPhysical = useCallback(async () => {
    if (!slug) return;
    try {
      const res = await api<{ data: MusicPhysicalCopyPublic[] }>(
        `/music/albums/${encodeURIComponent(slug)}/physical`,
      );
      setPhysicalCopies(res.data ?? []);
    } catch {
      // Non-blocking
    }
  }, [api, slug]);

  useEffect(() => {
    void loadPhysical();
  }, [loadPhysical]);

  const groupedByDisc = useMemo(() => {
    if (!album) return [];
    const map = new Map<number, TrackListItem[]>();
    for (const tr of album.tracks) {
      const disc = tr.discNumber ?? 1;
      const list = map.get(disc) ?? [];
      list.push(tr);
      map.set(disc, list);
    }
    return [...map.entries()].sort(([a], [b]) => a - b);
  }, [album]);

  const handlePlayAlbum = useCallback(
    async (shuffle = false) => {
      if (!slug) return;
      setPlayError(null);
      setStartingPlayback(true);
      try {
        const res = await api<{ data: PlaybackManifest[] }>(
          `/music/albums/${encodeURIComponent(slug)}/playback`,
        );
        const manifests = [...res.data];
        if (manifests.length === 0) return;
        if (shuffle) {
          for (let i = manifests.length - 1; i > 0; i--) {
            const j = Math.floor(Math.random() * (i + 1));
            [manifests[i], manifests[j]] = [manifests[j]!, manifests[i]!];
          }
        }
        await playManifest(manifests[0]!);
        for (let i = 1; i < manifests.length; i++) {
          await playManifest(manifests[i]!, { append: true });
        }
      } catch (err) {
        setPlayError(err instanceof Error ? err.message : t("playError"));
      } finally {
        setStartingPlayback(false);
      }
    },
    [api, playManifest, slug, t],
  );

  const handleQueueAlbum = useCallback(async () => {
    if (!slug) return;
    setPlayError(null);
    setStartingPlayback(true);
    try {
      const res = await api<{ data: PlaybackManifest[] }>(
        `/music/albums/${encodeURIComponent(slug)}/playback`,
      );
      for (const mf of res.data) {
        await playManifest(mf, { append: true });
      }
      setStatusMsg(`Added ${res.data.length} tracks to queue.`);
    } catch (err) {
      setPlayError(err instanceof Error ? err.message : t("playError"));
    } finally {
      setStartingPlayback(false);
    }
  }, [api, playManifest, slug, t]);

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

  async function toggleFavorite() {
    if (!album || !slug) return;
    const favorite = !album.userState.favorite;
    setSavingFav(true);
    try {
      await api(`/music/albums/${encodeURIComponent(slug)}/favorite`, {
        method: "PUT",
        body: JSON.stringify({ favorite }),
      });
      updateUserState(album.id, { favorite });
      if (user) {
        await queryClient.invalidateQueries({
          queryKey: [...accountQueryScope(user), "music", "albums"],
        });
      }
    } finally {
      setSavingFav(false);
    }
  }

  async function toggleTrackFavorite(track: TrackListItem) {
    const current = trackFavOverrides[track.id] ?? Boolean(track.favorite);
    const next = !current;
    setTrackFavOverrides((prev) => ({ ...prev, [track.id]: next }));
    try {
      await api(`/music/tracks/${track.id}/favorite`, {
        method: "PUT",
        body: JSON.stringify({ favorite: next }),
      });
    } catch {
      setTrackFavOverrides((prev) => ({ ...prev, [track.id]: current }));
    }
  }

  async function openLyrics(track: TrackListItem) {
    setLyricsTrack(track);
    setLyricsLoading(true);
    setLyricsText(track.lyrics ?? null);
    try {
      const res = await api<{ data: { lyrics: string | null } }>(
        `/music/tracks/${track.id}/lyrics`,
      );
      setLyricsText(res.data.lyrics);
    } finally {
      setLyricsLoading(false);
    }
  }

  async function fetchLyricsOnline() {
    if (!lyricsTrack) return;
    setLyricsLoading(true);
    try {
      const res = await api<{
        data: { lyrics: string | null; fetched: boolean };
      }>(`/music/tracks/${lyricsTrack.id}/lyrics/fetch`, {
        method: "POST",
        body: JSON.stringify({ overwrite: false }),
      });
      setLyricsText(res.data.lyrics);
      if (res.data.fetched) reload();
    } finally {
      setLyricsLoading(false);
    }
  }

  async function logManualListen(source: "manual" | "vinyl" | "cd" = "manual") {
    if (!slug) return;
    await api(`/music/albums/${encodeURIComponent(slug)}/listen`, {
      method: "POST",
      body: JSON.stringify({ source }),
    });
    setStatusMsg("Listening occurrence logged to your history.");
  }

  async function addPhysicalCopy() {
    if (!slug) return;
    await api(`/music/albums/${encodeURIComponent(slug)}/physical`, {
      method: "POST",
      body: JSON.stringify({
        format: physFormat,
        edition: physEdition.trim() || undefined,
        catalogNumber: physCatalog.trim() || undefined,
        colorVariant: physColor.trim() || undefined,
        location: physLocation.trim() || undefined,
      }),
    });
    setShowAddPhysical(false);
    setPhysEdition("");
    setPhysCatalog("");
    setPhysColor("");
    setPhysLocation("");
    await loadPhysical();
    setStatusMsg("Physical copy added to your collection.");
  }

  if (loading) return <LoadingState />;
  if (error || !album) {
    return <p className={mx.itemCardSub}>{error ?? t("loadError")}</p>;
  }

  const playableCount = album.tracks.filter((tr) => tr.representationId).length;
  const totalRuntime = formatTotalRuntime(album.tracks);
  const year = formatYear(album.releaseDate);
  const techSpec = formatTechSpec(album.tracks[0]);
  const alternateReleases = album.alternateReleases ?? [];
  const multiDisc = groupedByDisc.length > 1;
  const discMap = new Map(
    (album.discs ?? []).map((d) => [d.discNumber, d.title]),
  );

  return (
    <div className={mx.page}>
      <section className={mx.heroCard} aria-label={album.title}>
        <div className={mx.breadcrumbRow}>
          <Link to="/music/albums" className={mx.breadcrumbLink}>
            ← {t("albums")}
          </Link>
        </div>

        <div className={mx.heroGrid}>
          <div className={mx.artworkBox}>
            <AlbumCover coverFileId={album.coverFileId} title={album.title} />
          </div>

          <div className={mx.heroMeta}>
            <div className={mx.badgeRow}>
              <span className={`${mx.pill} ${mx.pillAccent}`}>
                {(album.releaseType ?? "album").toUpperCase()}
              </span>
              {album.editionLabel && (
                <span className={mx.pill}>{album.editionLabel}</span>
              )}
              {techSpec && <span className={mx.pill}>{techSpec}</span>}
              {playableCount === 0 && (
                <span className={mx.pill}>
                  {physicalCopies.length > 0 ? "Physical Only" : "Tracked"}
                </span>
              )}
            </div>

            <h1 className={mx.title}>{album.title}</h1>

            {album.artists.length > 0 && (
              <p className={mx.artistLine}>
                {album.artists.map((artist, i) => (
                  <span key={artist.id}>
                    {i > 0 ? ", " : ""}
                    <Link to={artistPath(artist.slug)}>{artist.name}</Link>
                  </span>
                ))}
              </p>
            )}

            <div className={mx.factStrip}>
              {year && <span className={mx.factItem}>{year}</span>}
              <span className={mx.factItem}>
                {album.tracks.length}{" "}
                {album.tracks.length === 1 ? "track" : "tracks"}
              </span>
              {totalRuntime && (
                <span className={mx.factItem}>{totalRuntime}</span>
              )}
              {album.recordLabel && (
                <span className={mx.factItem}>{album.recordLabel}</span>
              )}
              {album.catalogNumber && (
                <span className={mx.factItem}>{album.catalogNumber}</span>
              )}
            </div>

            {album.genres.length > 0 && (
              <div className={mx.badgeRow}>
                {album.genres.slice(0, 5).map((g) => (
                  <span key={g} className={mx.pill}>
                    {g}
                  </span>
                ))}
              </div>
            )}
          </div>

          <div className={mx.actionBar}>
            {playableCount > 0 ? (
              <Button
                type="button"
                variant="primary"
                disabled={startingPlayback}
                onClick={() => void handlePlayAlbum(false)}
              >
                <Icon icon={UiPlayIcon} size="sm" />
                <span>{startingPlayback ? t("loading") : t("playAlbum")}</span>
              </Button>
            ) : (
              <Button
                type="button"
                variant="primary"
                onClick={() =>
                  void logManualListen(
                    physicalCopies.some((c) => c.format?.startsWith("vinyl"))
                      ? "vinyl"
                      : "manual",
                  )
                }
              >
                <span>Log listen</span>
              </Button>
            )}

            {playableCount > 1 && (
              <Button
                type="button"
                disabled={startingPlayback}
                onClick={() => void handlePlayAlbum(true)}
              >
                Shuffle
              </Button>
            )}

            {playableCount > 0 && (
              <Button
                type="button"
                iconOnly
                aria-label="Add album to queue"
                title="Add album to queue"
                disabled={startingPlayback}
                onClick={() => void handleQueueAlbum()}
              >
                <Icon icon={UiQueueIcon} size="sm" />
              </Button>
            )}

            <Button
              type="button"
              iconOnly
              aria-label={
                album.userState.favorite ? t("unfavorite") : t("favorite")
              }
              title={album.userState.favorite ? t("unfavorite") : t("favorite")}
              aria-pressed={album.userState.favorite}
              disabled={savingFav}
              onClick={() => void toggleFavorite()}
            >
              <Icon
                icon={
                  album.userState.favorite ? UiHeartFilledIcon : UiHeartIcon
                }
                size="sm"
              />
            </Button>

            <ItemTags type="album" id={album.id} title={album.title} />
          </div>
        </div>

        {(playError || statusMsg) && (
          <div className={mx.statusToast} role="status">
            {playError ?? statusMsg}
          </div>
        )}
      </section>

      <div className={mx.tabStrip} role="tablist" aria-label="Album sections">
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === "tracks"}
          className={`${mx.tabBtn} ${activeTab === "tracks" ? mx.tabBtnActive : ""}`}
          onClick={() => setActiveTab("tracks")}
        >
          Tracks ({album.tracks.length})
        </button>
        {alternateReleases.length > 0 && (
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === "pressings"}
            className={`${mx.tabBtn} ${activeTab === "pressings" ? mx.tabBtnActive : ""}`}
            onClick={() => setActiveTab("pressings")}
          >
            Pressings ({alternateReleases.length + 1})
          </button>
        )}
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === "physical"}
          className={`${mx.tabBtn} ${activeTab === "physical" ? mx.tabBtnActive : ""}`}
          onClick={() => setActiveTab("physical")}
        >
          Physical ({physicalCopies.length})
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === "about"}
          className={`${mx.tabBtn} ${activeTab === "about" ? mx.tabBtnActive : ""}`}
          onClick={() => setActiveTab("about")}
        >
          About
        </button>
      </div>

      {activeTab === "tracks" && (
        <div className={mx.twoCol}>
          <div className={mx.section}>
            {groupedByDisc.map(([discNumber, discTracks]) => (
              <div key={discNumber} className={mx.section}>
                {multiDisc && (
                  <div className={mx.discHeader}>
                    <span>
                      Disc {discNumber}
                      {discMap.get(discNumber)
                        ? ` — ${discMap.get(discNumber)}`
                        : ""}
                    </span>
                  </div>
                )}
                <div className={mx.trackTable} role="list">
                  {discTracks.map((track, idx) => {
                    const isActive = isActivePlaybackSubject(
                      playbackState,
                      "track",
                      track.id,
                    );
                    const isPlaying =
                      isActive && playbackState.status === "playing";
                    const isFav =
                      trackFavOverrides[track.id] ?? Boolean(track.favorite);
                    return (
                      <div
                        key={track.id}
                        role="listitem"
                        className={`${mx.trackRow} ${isActive ? mx.trackRowActive : ""}`}
                      >
                        <span className={mx.trackNum}>
                          {track.trackNumber ?? idx + 1}
                        </span>
                        <div className={mx.trackInfo}>
                          <span className={mx.trackTitle}>{track.title}</span>
                          <span className={mx.trackSub}>
                            {track.artistCreditText ?? track.artists.join(", ")}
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
                            iconOnly
                            aria-label={
                              isFav
                                ? `Unfavorite ${track.title}`
                                : `Favorite ${track.title}`
                            }
                            aria-pressed={isFav}
                            onClick={() => void toggleTrackFavorite(track)}
                          >
                            <Icon
                              icon={isFav ? UiHeartFilledIcon : UiHeartIcon}
                              size="sm"
                            />
                          </Button>
                          <Button
                            type="button"
                            variant="subtle"
                            size="sm"
                            iconOnly
                            aria-label={`Lyrics for ${track.title}`}
                            title="Lyrics"
                            onClick={() => void openLyrics(track)}
                          >
                            <Icon icon={UiNotesIcon} size="sm" />
                          </Button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            ))}

            {lyricsTrack && (
              <section className={mx.section} aria-label="Track lyrics">
                <div className={mx.sectionHeader}>
                  <h2 className={mx.sectionTitle}>
                    Lyrics · {lyricsTrack.title}
                  </h2>
                  <div className={mx.trackActions}>
                    {canEdit && !lyricsText && (
                      <Button
                        type="button"
                        size="sm"
                        disabled={lyricsLoading}
                        onClick={() => void fetchLyricsOnline()}
                      >
                        Fetch from LRCLIB
                      </Button>
                    )}
                    <Button
                      type="button"
                      variant="subtle"
                      size="sm"
                      onClick={() => setLyricsTrack(null)}
                    >
                      Close
                    </Button>
                  </div>
                </div>
                {lyricsLoading ? (
                  <LoadingState />
                ) : lyricsText ? (
                  <div className={mx.lyricsBox}>{lyricsText}</div>
                ) : (
                  <p className={mx.itemCardSub}>
                    No lyrics stored for this track yet.
                  </p>
                )}
              </section>
            )}
          </div>

          <div className={mx.section}>
            <SubjectRatingControl
              subjectType="album"
              subjectId={album.id}
              moduleId="music"
            />
            <WorkShelfDiscovery subjectType="album" subjectId={album.id} />
          </div>
        </div>
      )}

      {activeTab === "pressings" && (
        <section className={mx.section}>
          <h2 className={mx.sectionTitle}>
            Releases &amp; Alternate Pressings
          </h2>
          <div className={mx.cardList}>
            <div className={mx.itemCard}>
              <div className={mx.itemCardMain}>
                <span className={mx.itemCardTitle}>
                  {album.title}
                  {album.editionLabel ? ` (${album.editionLabel})` : ""}
                </span>
                <span className={mx.itemCardSub}>
                  Current release ·{" "}
                  {[
                    year,
                    album.releaseCountry,
                    album.recordLabel,
                    album.catalogNumber,
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </span>
              </div>
              <span className={`${mx.pill} ${mx.pillAccent}`}>Viewing</span>
            </div>
            {alternateReleases.map((alt) => (
              <Link
                key={alt.id}
                to={albumPath(alt.slug)}
                className={mx.itemCard}
                style={{ textDecoration: "none" }}
              >
                <div className={mx.itemCardMain}>
                  <span className={mx.itemCardTitle}>
                    {alt.title}
                    {alt.editionLabel ? ` (${alt.editionLabel})` : ""}
                  </span>
                  <span className={mx.itemCardSub}>
                    {[
                      formatYear(alt.releaseDate),
                      alt.releaseCountry,
                      alt.recordLabel,
                      alt.catalogNumber,
                      alt.mediaFormat,
                    ]
                      .filter(Boolean)
                      .join(" · ") || "Alternate release"}
                  </span>
                </div>
                <span className={mx.pill}>Open</span>
              </Link>
            ))}
          </div>
        </section>
      )}

      {activeTab === "physical" && (
        <section className={mx.section}>
          <div className={mx.sectionHeader}>
            <h2 className={mx.sectionTitle}>
              Physical Collection (Vinyl, CD &amp; Cassette)
            </h2>
            {canManagePhysical && (
              <div className={mx.trackActions}>
                <Button
                  type="button"
                  size="sm"
                  onClick={() =>
                    void logManualListen(
                      physicalCopies.some((c) => c.format?.startsWith("vinyl"))
                        ? "vinyl"
                        : "cd",
                    )
                  }
                >
                  Log Physical Listen
                </Button>
                <Button
                  type="button"
                  size="sm"
                  onClick={() => setShowAddPhysical((v) => !v)}
                >
                  {showAddPhysical ? "Cancel" : "+ Add Physical Copy"}
                </Button>
              </div>
            )}
          </div>

          {showAddPhysical && (
            <div className={mx.inlineForm}>
              <Select
                aria-label="Physical format"
                value={physFormat}
                onChange={(e) => setPhysFormat(e.target.value)}
              >
                {MUSIC_PHYSICAL_FORMATS.map((fmt) => (
                  <option key={fmt} value={fmt}>
                    {formatPhysicalFormat(fmt)}
                  </option>
                ))}
              </Select>
              <Input
                placeholder="Pressing / Edition (e.g. 180g Gatefold)"
                value={physEdition}
                onChange={(e) => setPhysEdition(e.target.value)}
              />
              <Input
                placeholder="Catalog # (e.g. WARP LP 123)"
                value={physCatalog}
                onChange={(e) => setPhysCatalog(e.target.value)}
              />
              <Input
                placeholder="Color variant (e.g. Translucent Amber)"
                value={physColor}
                onChange={(e) => setPhysColor(e.target.value)}
              />
              <Input
                placeholder="Shelf / Location"
                value={physLocation}
                onChange={(e) => setPhysLocation(e.target.value)}
              />
              <Button
                type="button"
                variant="primary"
                onClick={() => void addPhysicalCopy()}
              >
                Save Copy
              </Button>
            </div>
          )}

          {physicalCopies.length === 0 ? (
            <p className={mx.itemCardSub}>
              No physical vinyl, CD, or cassette copies recorded for this
              release yet.
            </p>
          ) : (
            <div className={mx.cardList}>
              {physicalCopies.map((copy) => (
                <div key={copy.id} className={mx.itemCard}>
                  <div className={mx.itemCardMain}>
                    <span className={mx.itemCardTitle}>
                      {formatPhysicalFormat(copy.format)}
                      {copy.edition ? ` — ${copy.edition}` : ""}
                    </span>
                    <span className={mx.itemCardSub}>
                      {[
                        copy.catalogNumber,
                        copy.colorVariant,
                        copy.pressingCountry,
                        copy.pressingYear ? String(copy.pressingYear) : null,
                        copy.rpm,
                        copy.location,
                        copy.condition,
                      ]
                        .filter(Boolean)
                        .join(" · ") || "Physical holding"}
                    </span>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      )}

      {activeTab === "about" && (
        <section className={mx.section}>
          <h2 className={mx.sectionTitle}>Release Details</h2>
          {album.description && <p>{album.description}</p>}
          <div className={mx.cardList}>
            <div className={mx.itemCard}>
              <span className={mx.itemCardSub}>Release Type</span>
              <span className={mx.itemCardTitle}>
                {[album.releaseType ?? "album", ...(album.secondaryTypes ?? [])]
                  .join(" · ")
                  .toUpperCase()}
              </span>
            </div>
            {album.recordLabel && (
              <div className={mx.itemCard}>
                <span className={mx.itemCardSub}>Record Label</span>
                <span className={mx.itemCardTitle}>{album.recordLabel}</span>
              </div>
            )}
            {album.catalogNumber && (
              <div className={mx.itemCard}>
                <span className={mx.itemCardSub}>Catalog Number</span>
                <span className={mx.itemCardTitle}>{album.catalogNumber}</span>
              </div>
            )}
            {album.tracks.some(
              (tr) => tr.codec || tr.replaygainTrackGainDb != null,
            ) && (
              <div className={mx.itemCard}>
                <span className={mx.itemCardSub}>Audio &amp; ReplayGain</span>
                <span className={mx.itemCardTitle}>
                  {[
                    techSpec,
                    album.tracks[0]?.lossless ? "Lossless" : null,
                    album.tracks[0]?.replaygainAlbumGainDb != null
                      ? `Album RG ${album.tracks[0].replaygainAlbumGainDb > 0 ? "+" : ""}${album.tracks[0].replaygainAlbumGainDb.toFixed(1)} dB`
                      : album.tracks[0]?.replaygainTrackGainDb != null
                        ? `Track RG ${album.tracks[0].replaygainTrackGainDb > 0 ? "+" : ""}${album.tracks[0].replaygainTrackGainDb.toFixed(1)} dB`
                        : null,
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </span>
              </div>
            )}
            {album.barcode && (
              <div className={mx.itemCard}>
                <span className={mx.itemCardSub}>Barcode</span>
                <span className={mx.itemCardTitle}>{album.barcode}</span>
              </div>
            )}
            {album.musicbrainzReleaseId && (
              <div className={mx.itemCard}>
                <span className={mx.itemCardSub}>MusicBrainz Release ID</span>
                <span className={mx.itemCardTitle}>
                  {album.musicbrainzReleaseId}
                </span>
              </div>
            )}
          </div>
        </section>
      )}
      <ManualProgressControl
        workType="album"
        workId={album.id}
        mediaType="music"
      />
      <WorkJournalSection
        workType="album"
        workId={album.id}
        workTitle={album.title}
      />
      <WorkSocialContextSection workType="album" workId={album.id} />
    </div>
  );
}
