import { useCallback, useEffect, useMemo, useState } from "react";
import { Link, useParams } from "react-router";
import { useTranslation } from "react-i18next";
import type { MovieDetail } from "@shared/movies";
import type { PlaybackManifest } from "@shared/playback";
import type {
  PlannedItemPublic,
  VideoEditionPublic,
  VideoExtraPublic,
  VideoPhysicalCopyPublic,
  WatchOccurrencePublic,
} from "@shared/video-domain";
import { api } from "../../api";
import { useAccountApi } from "../../useAccountApi";
import { useMovieDetail } from "../../../hooks/movies/useMovieDetail";
import { MovieCover } from "../../../components/movies/MovieCover";
import { ManualProgressControl } from "../../../components/journal/ManualProgressControl";
import { WorkJournalSection } from "../../../components/journal/WorkJournalSection";
import { WorkSocialContextSection } from "../../../components/social/WorkSocialContextSection";
import { Button, Input, Select } from "../../../components/primitives";
import { ErrorState, LoadingState } from "../../../components/states";
import { StatusIndicator } from "../../../components/ui";
import { MediaProgress } from "../../../components/ui/MediaProgress";
import { SubjectRatingControl } from "../../../components/ratings/SubjectRatingControl";
import { PERMISSIONS } from "@shared/permissions";
import { usePermission } from "../../auth-context";
import { WorkShelfDiscovery } from "../../../components/work-detail/WorkShelfDiscovery";
import { RelatedMediaSection } from "../../../components/work-detail/RelatedMediaSection";
import {
  isActivePlaybackSubject,
  usePlayback,
} from "../../../playback/context/PlaybackContext";
import { useDownloads } from "../../../downloads/useDownloads";
import { movieCollectionPath, moviePersonPath } from "../../../routes/paths";
import { ItemTags } from "../ItemTags";
import vx from "../../../components/video/video-experience.module.css";

type MovieTab = "overview" | "versions" | "physical" | "history";

function formatRuntime(seconds: number | null | undefined): string | null {
  if (seconds == null || seconds <= 0) return null;
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  if (h > 0) return `${h}h ${m}m`;
  return `${m}m`;
}

function selectPrimaryRepresentationId(movie: MovieDetail): string | null {
  const progressRepId = movie.userState.progressRepresentationId;
  if (
    progressRepId &&
    movie.representations.some((r) => r.id === progressRepId)
  ) {
    return progressRepId;
  }
  return movie.representations[0]?.id ?? null;
}

export function MovieDetailPage() {
  const accountApi = useAccountApi();
  const { t } = useTranslation("movies");
  const { t: td } = useTranslation("downloads");
  const { slug } = useParams<{ slug: string }>();
  const canManage = usePermission(PERMISSIONS.MOVIES_WRITE);
  const { movie, loading, error, updateUserState } = useMovieDetail(slug);
  const { playManifest, state: playbackState, pause, resume } = usePlayback();
  const { getDownloadForFile, startDownload } = useDownloads();

  const [activeTab, setActiveTab] = useState<MovieTab>("overview");
  const [startingPlayback, setStartingPlayback] = useState(false);
  const [playError, setPlayError] = useState<string | null>(null);
  const [descExpanded, setDescExpanded] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  // Wave 2 personal state & ownership data
  const [inWatchlist, setInWatchlist] = useState(false);
  const [inAcquisitionWishlist, setInAcquisitionWishlist] = useState(false);
  const [watches, setWatches] = useState<WatchOccurrencePublic[]>([]);
  const [editions, setEditions] = useState<VideoEditionPublic[]>([]);
  const [selectedEditionId, setSelectedEditionId] = useState<string>("");
  const [extras, setExtras] = useState<VideoExtraPublic[]>([]);
  const [physicalCopies, setPhysicalCopies] = useState<
    VideoPhysicalCopyPublic[]
  >([]);
  const [showAddPhysical, setShowAddPhysical] = useState(false);
  const [newCopyFormat, setNewCopyFormat] = useState("4k_uhd");
  const [newCopyEdition, setNewCopyEdition] = useState("");
  const [newCopyLocation, setNewCopyLocation] = useState("");
  const [busyAction, setBusyAction] = useState(false);

  const loadDomainState = useCallback(async (movieId: string) => {
    try {
      const [plannedRes, watchRes, edRes, exRes, physRes] = await Promise.all([
        api<{ data: PlannedItemPublic[] }>("/planned?subjectType=movie"),
        api<{
          data: { watchCount: number; occurrences: WatchOccurrencePublic[] };
        }>(`/video/movie/${movieId}/watches`),
        api<{ data: VideoEditionPublic[] }>(`/video/movie/${movieId}/editions`),
        api<{ data: VideoExtraPublic[] }>(`/video/movie/${movieId}/extras`),
        api<{ data: VideoPhysicalCopyPublic[] }>(
          `/video/movie/${movieId}/physical`,
        ),
      ]);
      const planned = plannedRes.data ?? [];
      setInWatchlist(
        planned.some((p) => p.subjectId === movieId && p.intent === "planned"),
      );
      setInAcquisitionWishlist(
        planned.some(
          (p) => p.subjectId === movieId && p.intent === "acquisition_wishlist",
        ),
      );
      setWatches(watchRes.data?.occurrences ?? []);
      const eds = edRes.data ?? [];
      setEditions(eds);
      if (eds.length > 0) {
        const def = eds.find((e) => e.isDefault) ?? eds[0]!;
        setSelectedEditionId((prev) => prev || def.id);
      }
      setExtras(exRes.data ?? []);
      setPhysicalCopies(physRes.data ?? []);
    } catch {
      // Graceful fallback
    }
  }, []);

  useEffect(() => {
    if (movie?.id) void loadDomainState(movie.id);
  }, [movie?.id, loadDomainState]);

  const primaryRepresentationId = useMemo(
    () => (movie ? selectPrimaryRepresentationId(movie) : null),
    [movie],
  );
  const primaryRep = movie?.representations.find(
    (r) => r.id === primaryRepresentationId,
  );
  const primaryFileId =
    primaryRep?.files.find((f) => f.role === "content")?.id ??
    primaryRep?.files[0]?.id;
  const videoDownload = primaryFileId
    ? getDownloadForFile(primaryFileId)
    : undefined;
  const hasPlayableFile = Boolean(primaryFileId);

  const isThisMovieActive = useMemo(
    () =>
      movie ? isActivePlaybackSubject(playbackState, "movie", movie.id) : false,
    [movie, playbackState],
  );
  const isThisMoviePlaying =
    isThisMovieActive &&
    (playbackState.status === "playing" || playbackState.status === "loading");

  const handlePlay = useCallback(async () => {
    if (!movie) return;
    if (
      isThisMovieActive &&
      playbackState.status === "paused" &&
      playbackState.currentItem?.representationId === primaryRepresentationId
    ) {
      resume();
      return;
    }
    if (isThisMoviePlaying) {
      pause();
      return;
    }
    setPlayError(null);
    setStartingPlayback(true);
    try {
      const manifestRes = primaryRepresentationId
        ? await accountApi<{ data: PlaybackManifest }>(
            `/representations/${primaryRepresentationId}/playback`,
          )
        : await accountApi<{ data: PlaybackManifest }>(
            `/movies/${movie.slug}/playback`,
          );
      await playManifest({ ...manifestRes.data, sessionMode: "persistent" });
    } catch (err) {
      setPlayError(err instanceof Error ? err.message : t("playbackError"));
    } finally {
      setStartingPlayback(false);
    }
  }, [
    movie,
    isThisMovieActive,
    isThisMoviePlaying,
    playbackState.status,
    playbackState.currentItem?.representationId,
    primaryRepresentationId,
    resume,
    pause,
    accountApi,
    playManifest,
    t,
  ]);

  if (loading) return <LoadingState />;
  if (error || !movie || !slug) {
    return <ErrorState message={error ?? t("movieNotFound")} />;
  }

  const toggleFavorite = async () => {
    const next = !movie.userState.favorite;
    await accountApi(`/movies/${movie.slug}/favorite`, {
      method: "PUT",
      body: JSON.stringify({ favorite: next }),
    });
    updateUserState({ favorite: next });
  };

  const togglePlanned = async (intent: "planned" | "acquisition_wishlist") => {
    setBusyAction(true);
    setMoreOpen(false);
    const active = intent === "planned" ? inWatchlist : inAcquisitionWishlist;
    try {
      if (active) {
        await api(`/planned/movie/${movie.id}?intent=${intent}`, {
          method: "DELETE",
        });
      } else {
        await api(`/planned/movie/${movie.id}`, {
          method: "PUT",
          body: JSON.stringify({ intent }),
        });
      }
      await loadDomainState(movie.id);
    } finally {
      setBusyAction(false);
    }
  };

  const logWatch = async () => {
    setBusyAction(true);
    setMoreOpen(false);
    try {
      await api(`/video/movie/${movie.id}/watches`, {
        method: "POST",
        body: JSON.stringify({
          source: "manual",
          editionId: selectedEditionId || null,
        }),
      });
      await loadDomainState(movie.id);
      setStatusMessage(
        watches.length > 0 ? "Rewatch logged" : "Marked as watched",
      );
    } finally {
      setBusyAction(false);
    }
  };

  const resetProgress = async () => {
    setBusyAction(true);
    setMoreOpen(false);
    try {
      await api(`/video/movie/${movie.id}/progress/reset`, { method: "POST" });
      setStatusMessage("Resume position reset (watch history preserved)");
    } finally {
      setBusyAction(false);
    }
  };

  const addPhysicalCopy = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusyAction(true);
    try {
      await api(`/video/movie/${movie.id}/physical`, {
        method: "POST",
        body: JSON.stringify({
          format: newCopyFormat,
          edition: newCopyEdition.trim() || null,
          location: newCopyLocation.trim() || null,
        }),
      });
      setNewCopyEdition("");
      setNewCopyLocation("");
      setShowAddPhysical(false);
      await loadDomainState(movie.id);
      setStatusMessage("Physical copy added");
    } finally {
      setBusyAction(false);
    }
  };

  const progress = movie.userState.progress;
  const progressPct =
    progress?.durationSeconds && progress.positionSeconds > 0
      ? Math.round((progress.positionSeconds / progress.durationSeconds) * 100)
      : null;
  const hasProgress =
    progressPct != null && progressPct > 0 && progressPct < 98;
  const runtime = formatRuntime(movie.runtimeSeconds);
  const year = movie.releaseDate?.slice(0, 4);
  const directors = movie.credits.filter((c) =>
    c.role.toLowerCase().includes("director"),
  );
  const cast = movie.credits.filter(
    (c) => !c.role.toLowerCase().includes("director"),
  );
  const backdropFileId =
    (movie as MovieDetail & { backdropFileId?: string | null })
      .backdropFileId ?? movie.coverFileId;
  const availabilityLabel = hasPlayableFile
    ? null
    : physicalCopies.length > 0
      ? "Physical Copy Only"
      : "Tracked · No local file";

  return (
    <div className={vx.page}>
      {playError && (
        <div role="alert" className={vx.statusToast}>
          {playError}
        </div>
      )}

      {/* Responsive Height-Constrained Artwork Hero */}
      <section className={vx.heroCard}>
        <div className={vx.backdropWrap}>
          {backdropFileId && (
            <img
              src={`/api/v1/files/${backdropFileId}/content`}
              alt=""
              className={vx.backdropImg}
            />
          )}
          <div className={vx.backdropScrim} aria-hidden="true" />
          <Link to="/movies/browse" className={vx.heroBreadcrumb}>
            ← {t("title")}
          </Link>
        </div>

        <div className={vx.heroBody}>
          <div className={vx.posterFrame}>
            <MovieCover coverFileId={movie.coverFileId} title={movie.title} />
          </div>

          <div className={vx.heroMetaCol}>
            <div className={vx.titleRow}>
              <h1 className={vx.title}>{movie.title}</h1>
              {availabilityLabel && (
                <StatusIndicator role="neutral" label={availabilityLabel} />
              )}
              {watches.length > 0 && (
                <StatusIndicator
                  role="success"
                  label={`Watched ${watches.length}×`}
                />
              )}
            </div>

            {movie.subtitle && <p className={vx.tagline}>{movie.subtitle}</p>}

            <div className={vx.metaStrip}>
              {year && <span>{year}</span>}
              {runtime && <span className={vx.metaDot}>{runtime}</span>}
              {movie.contentRating && (
                <span className={vx.metaPill}>{movie.contentRating}</span>
              )}
              {movie.genres.length > 0 && (
                <span className={vx.metaDot}>
                  {movie.genres.slice(0, 3).join(", ")}
                </span>
              )}
              {movie.studio && (
                <span className={vx.metaDot}>{movie.studio}</span>
              )}
            </div>

            {directors.length > 0 && (
              <p className={vx.directorLine}>
                Directed by{" "}
                {directors.map((d, i) => (
                  <span key={d.id}>
                    {i > 0 ? ", " : ""}
                    <Link to={moviePersonPath(d.personSlug)}>{d.name}</Link>
                  </span>
                ))}
              </p>
            )}

            {hasProgress && progressPct != null && (
              <MediaProgress
                fraction={progressPct / 100}
                label={`${progressPct}% watched`}
                className={vx.progressBar}
                fillClassName={vx.progressFill}
              />
            )}
          </div>

          <div className={vx.actionBar}>
            {hasPlayableFile ? (
              <Button
                type="button"
                variant="primary"
                disabled={startingPlayback}
                onClick={() => void handlePlay()}
              >
                {isThisMoviePlaying
                  ? t("pause")
                  : hasProgress
                    ? `${t("continueWatching")} (${progressPct}%)`
                    : t("watch")}
              </Button>
            ) : (
              <Button
                type="button"
                variant="primary"
                disabled={busyAction}
                onClick={() => void logWatch()}
              >
                {watches.length > 0 ? "Log Rewatch" : "Mark Watched"}
              </Button>
            )}

            {editions.length > 1 && (
              <select
                aria-label="Creative edition"
                className={vx.editionSelect}
                value={selectedEditionId}
                onChange={(e) => setSelectedEditionId(e.target.value)}
              >
                {editions.map((ed) => (
                  <option key={ed.id} value={ed.id}>
                    {ed.title}
                  </option>
                ))}
              </select>
            )}

            <Button
              type="button"
              disabled={busyAction}
              aria-pressed={inWatchlist}
              onClick={() => void togglePlanned("planned")}
            >
              {inWatchlist ? "In Watchlist" : "+ Watchlist"}
            </Button>

            <Button
              type="button"
              aria-pressed={movie.userState.favorite}
              onClick={() => void toggleFavorite()}
            >
              {movie.userState.favorite ? "★ Favorited" : "☆ Favorite"}
            </Button>

            <ItemTags type="movie" id={movie.id} title={movie.title} />

            <div className={vx.overflowWrap}>
              <Button
                type="button"
                aria-expanded={moreOpen}
                aria-haspopup="menu"
                onClick={() => setMoreOpen((v) => !v)}
              >
                ···
              </Button>
              {moreOpen && (
                <div className={vx.overflowMenu} role="menu">
                  {hasPlayableFile && (
                    <button
                      type="button"
                      role="menuitem"
                      className={vx.overflowItem}
                      onClick={() => void logWatch()}
                    >
                      {watches.length > 0 ? "Log Rewatch" : "Mark Watched"}
                    </button>
                  )}
                  <button
                    type="button"
                    role="menuitem"
                    className={vx.overflowItem}
                    onClick={() => void togglePlanned("acquisition_wishlist")}
                  >
                    {inAcquisitionWishlist
                      ? "Remove from Buy Wishlist"
                      : "Add to Acquisition Wishlist"}
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    className={vx.overflowItem}
                    onClick={() => void resetProgress()}
                  >
                    Reset Resume Progress
                  </button>
                  {primaryFileId && primaryRep && (
                    <button
                      type="button"
                      role="menuitem"
                      className={vx.overflowItem}
                      disabled={videoDownload?.status === "available"}
                      onClick={() => {
                        setMoreOpen(false);
                        void startDownload(primaryFileId, primaryRep.id);
                      }}
                    >
                      {videoDownload?.status === "available"
                        ? td("downloaded")
                        : td("download")}
                    </button>
                  )}
                  <button
                    type="button"
                    role="menuitem"
                    className={vx.overflowItem}
                    onClick={() => {
                      setMoreOpen(false);
                      setStatusMessage(
                        "Recommendation link copied to clipboard",
                      );
                      void navigator.clipboard?.writeText(window.location.href);
                    }}
                  >
                    Recommend / Share Link
                  </button>
                </div>
              )}
            </div>
          </div>

          {statusMessage && (
            <div
              role="status"
              className={vx.statusToast}
              style={{ gridColumn: "1 / -1" }}
            >
              {statusMessage}
            </div>
          )}
        </div>
      </section>

      {/* Progressive Disclosure Tabs */}
      <nav className={vx.tabStrip} role="tablist" aria-label="Movie sections">
        {(
          [
            ["overview", "Overview"],
            [
              "versions",
              `Versions & Extras (${movie.representations.length + extras.length})`,
            ],
            ["physical", `Physical & Ownership (${physicalCopies.length})`],
            ["history", `History & Reviews (${watches.length})`],
          ] as const
        ).map(([id, label]) => (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={activeTab === id}
            className={`${vx.tabBtn} ${activeTab === id ? vx.tabBtnActive : ""}`}
            onClick={() => setActiveTab(id)}
          >
            {label}
          </button>
        ))}
      </nav>

      {activeTab === "overview" && (
        <div className={vx.twoColGrid}>
          <div className={vx.page}>
            {movie.description && (
              <section className={vx.section}>
                <h2 className={vx.sectionTitle}>Synopsis</h2>
                <p
                  className={`${vx.synopsis} ${!descExpanded && movie.description.length > 320 ? vx.synopsisClamped : ""}`}
                >
                  {movie.description}
                </p>
                {movie.description.length > 320 && (
                  <div>
                    <Button
                      type="button"
                      onClick={() => setDescExpanded((v) => !v)}
                    >
                      {descExpanded ? t("showLess") : t("showMore")}
                    </Button>
                  </div>
                )}
              </section>
            )}

            {cast.length > 0 && (
              <section className={vx.section}>
                <h2 className={vx.sectionTitle}>Cast &amp; Crew</h2>
                <div className={vx.castRail}>
                  {cast.map((c) => (
                    <Link
                      key={c.id}
                      to={moviePersonPath(c.personSlug)}
                      className={vx.castCard}
                    >
                      <div className={vx.castAvatar}>
                        {c.name
                          .split(" ")
                          .map((p) => p[0])
                          .join("")
                          .slice(0, 2)
                          .toUpperCase()}
                      </div>
                      <span className={vx.castName}>{c.name}</span>
                      <span className={vx.castRole}>
                        {c.character || c.role}
                      </span>
                    </Link>
                  ))}
                </div>
              </section>
            )}

            {movie.collections.length > 0 && (
              <section className={vx.section}>
                <h2 className={vx.sectionTitle}>
                  Collections &amp; Franchises
                </h2>
                <div className={vx.cardList}>
                  {movie.collections.map((col) => (
                    <Link
                      key={col.id}
                      to={movieCollectionPath(col.slug)}
                      className={vx.itemCard}
                      style={{ textDecoration: "none" }}
                    >
                      <div className={vx.itemCardMain}>
                        <span className={vx.itemCardTitle}>{col.title}</span>
                        <span className={vx.itemCardSub}>
                          View collection →
                        </span>
                      </div>
                    </Link>
                  ))}
                </div>
              </section>
            )}

            <WorkShelfDiscovery subjectType="movie" subjectId={movie.id} />
            <RelatedMediaSection
              entityType="movie"
              entityId={movie.id}
              entitySlug={movie.slug}
              canManage={canManage}
            />
          </div>

          <div>
            <SubjectRatingControl
              subjectType="movie"
              subjectId={movie.id}
              moduleId="movies"
            />
          </div>
        </div>
      )}

      {activeTab === "versions" && (
        <div className={vx.page}>
          {editions.length > 0 && (
            <section className={vx.section}>
              <h2 className={vx.sectionTitle}>Creative Editions &amp; Cuts</h2>
              <div className={vx.cardList}>
                {editions.map((ed) => (
                  <div key={ed.id} className={vx.itemCard}>
                    <div className={vx.itemCardMain}>
                      <span className={vx.itemCardTitle}>
                        {ed.title}
                        {ed.releaseYear ? ` (${ed.releaseYear})` : ""}
                      </span>
                      <span className={vx.itemCardSub}>
                        {ed.editionKind.replace(/_/g, " ")} ·{" "}
                        {formatRuntime(ed.runtimeSeconds) ?? "Runtime n/a"} ·{" "}
                        {ed.representationCount} technical encode(s)
                      </span>
                    </div>
                    {ed.isDefault && (
                      <StatusIndicator role="neutral" label="Default Cut" />
                    )}
                  </div>
                ))}
              </div>
            </section>
          )}

          <section className={vx.section}>
            <h2 className={vx.sectionTitle}>Technical Representations</h2>
            {movie.representations.length === 0 ? (
              <p className={vx.itemCardSub}>
                No local video files attached. This title is tracked filelessly.
              </p>
            ) : (
              <div className={vx.cardList}>
                {movie.representations.map((rep, idx) => (
                  <div key={rep.id} className={vx.itemCard}>
                    <div className={vx.itemCardMain}>
                      <span className={vx.itemCardTitle}>
                        {rep.format.toUpperCase()} Encode #{idx + 1}
                      </span>
                      <span className={vx.itemCardSub}>
                        {rep.files
                          .map(
                            (f) =>
                              `${f.mediaType ?? "video"} (${Math.round((f.size ?? 0) / (1024 * 1024))} MB)`,
                          )
                          .join(" · ")}
                      </span>
                    </div>
                    <Button type="button" onClick={() => void handlePlay()}>
                      Play
                    </Button>
                  </div>
                ))}
              </div>
            )}
          </section>

          <section className={vx.section}>
            <h2 className={vx.sectionTitle}>Extras &amp; Trailers</h2>
            {extras.length === 0 ? (
              <p className={vx.itemCardSub}>
                No extras or trailers linked yet.
              </p>
            ) : (
              <div className={vx.cardList}>
                {extras.map((ex) => (
                  <div key={ex.id} className={vx.itemCard}>
                    <div className={vx.itemCardMain}>
                      <span className={vx.itemCardTitle}>{ex.title}</span>
                      <span className={vx.itemCardSub}>
                        {ex.extraKind.replace(/_/g, " ")}
                        {ex.runtimeSeconds
                          ? ` · ${formatRuntime(ex.runtimeSeconds)}`
                          : ""}
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>
      )}

      {activeTab === "physical" && (
        <section className={vx.section}>
          <div className={vx.seasonHeader}>
            <h2 className={vx.sectionTitle}>Physical Media &amp; Box Sets</h2>
            <Button type="button" onClick={() => setShowAddPhysical((v) => !v)}>
              {showAddPhysical ? "Cancel" : "+ Add Physical Copy"}
            </Button>
          </div>

          {showAddPhysical && (
            <form
              onSubmit={(e) => void addPhysicalCopy(e)}
              className={vx.inlineForm}
            >
              <Select
                aria-label="Physical format"
                value={newCopyFormat}
                onChange={(e) => setNewCopyFormat(e.target.value)}
              >
                <option value="4k_uhd">4K UHD Blu-ray</option>
                <option value="blu_ray">Blu-ray</option>
                <option value="steelbook">Steelbook</option>
                <option value="dvd">DVD</option>
                <option value="box_set">Box Set</option>
              </Select>
              <Input
                placeholder="Edition (e.g. Criterion, Collector's)"
                value={newCopyEdition}
                onChange={(e) => setNewCopyEdition(e.target.value)}
              />
              <Input
                placeholder="Shelf location"
                value={newCopyLocation}
                onChange={(e) => setNewCopyLocation(e.target.value)}
              />
              <Button type="submit" variant="primary" disabled={busyAction}>
                Save Copy
              </Button>
            </form>
          )}

          {physicalCopies.length === 0 ? (
            <p className={vx.itemCardSub}>No physical copies recorded.</p>
          ) : (
            <div className={vx.cardList}>
              {physicalCopies.map((copy) => (
                <div key={copy.id} className={vx.itemCard}>
                  <div className={vx.itemCardMain}>
                    <span className={vx.itemCardTitle}>
                      {copy.format?.replace(/_/g, " ").toUpperCase() ?? "DISC"}
                      {copy.edition ? ` — ${copy.edition}` : ""}
                      {copy.boxSetTitle ? ` (${copy.boxSetTitle})` : ""}
                    </span>
                    <span className={vx.itemCardSub}>
                      {[
                        copy.regionCode,
                        copy.location,
                        copy.condition,
                        copy.upcEan,
                      ]
                        .filter(Boolean)
                        .join(" · ") || "Owned copy"}
                    </span>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      )}

      {activeTab === "history" && (
        <section className={vx.section}>
          <div className={vx.seasonHeader}>
            <h2 className={vx.sectionTitle}>Watch History &amp; Rewatches</h2>
            <Button
              type="button"
              disabled={busyAction}
              onClick={() => void logWatch()}
            >
              {watches.length > 0 ? "+ Log Rewatch" : "+ Log Watch"}
            </Button>
          </div>
          {watches.length === 0 ? (
            <p className={vx.itemCardSub}>
              No watches recorded yet. Log a watch or finish playing to start
              your diary.
            </p>
          ) : (
            <div className={vx.cardList}>
              {watches.map((w) => (
                <div key={w.id} className={vx.itemCard}>
                  <div className={vx.itemCardMain}>
                    <span className={vx.itemCardTitle}>
                      {new Date(w.watchedAt).toLocaleDateString()}
                      {w.isRewatch ? " · Rewatch" : " · First watch"}
                    </span>
                    <span className={vx.itemCardSub}>
                      Source: {w.source}
                      {w.notes ? ` · ${w.notes}` : ""}
                    </span>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      )}
      <ManualProgressControl
        workType="movie"
        workId={movie.id}
        mediaType="movies"
        durationSeconds={movie.runtimeSeconds ?? null}
        repeatCount={watches.length}
      />
      <WorkJournalSection
        workType="movie"
        workId={movie.id}
        workTitle={movie.title}
      />
      <WorkSocialContextSection workType="movie" workId={movie.id} />
    </div>
  );
}
