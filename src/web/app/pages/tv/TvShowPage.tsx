import { useCallback, useEffect, useMemo, useState } from "react";
import { Link, useParams } from "react-router";
import { useTranslation } from "react-i18next";
import type { TvEpisodeListItem, TvSeasonDetail } from "@shared/tv";
import type {
  PlannedItemPublic,
  TvEpisodeOrderEntryPublic,
  TvEpisodeOrderPublic,
  VideoExtraPublic,
  VideoPhysicalCopyPublic,
} from "@shared/video-domain";
import { api } from "../../api";
import { useTvShowDetail } from "../../../hooks/tv/useTvShowDetail";
import { TvCover } from "../../../components/tv/TvCover";
import { Button, ButtonLink } from "../../../components/primitives";
import { StatusIndicator } from "../../../components/ui";
import { ErrorState, LoadingState } from "../../../components/states";
import { ItemTags } from "../ItemTags";
import { ManualProgressControl } from "../../../components/journal/ManualProgressControl";
import { WorkJournalSection } from "../../../components/journal/WorkJournalSection";
import { WorkSocialContextSection } from "../../../components/social/WorkSocialContextSection";
import { PERMISSIONS } from "@shared/permissions";
import { usePermission } from "../../auth-context";
import { WorkShelfDiscovery } from "../../../components/work-detail/WorkShelfDiscovery";
import { RelatedMediaSection } from "../../../components/work-detail/RelatedMediaSection";
import { SubjectRatingControl } from "../../../components/ratings/SubjectRatingControl";
import { tvEpisodePath } from "../../../routes/paths";
import styles from "../../../components/video/video-experience.module.css";

type TvTab = "episodes" | "overview" | "extras";

interface EpisodeStatusBadge {
  label: string;
  role: "success" | "warning" | "neutral";
}

function formatRuntime(seconds: number | null | undefined): string | null {
  if (seconds == null || seconds <= 0) return null;
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  if (h > 0) return `${h}h ${m}m`;
  return `${m}m`;
}

function getEpisodeStatus(ep: TvEpisodeListItem): EpisodeStatusBadge {
  if (ep.completed) return { label: "Watched", role: "success" };
  if (ep.progress && ep.progress.positionSeconds > 0) {
    const pct =
      ep.progress.durationSeconds && ep.progress.durationSeconds > 0
        ? Math.round(
            (ep.progress.positionSeconds / ep.progress.durationSeconds) * 100,
          )
        : null;
    return {
      label: pct != null ? `In Progress · ${pct}%` : "In Progress",
      role: "warning",
    };
  }
  const todayIso = new Date().toISOString().slice(0, 10);
  if (ep.airDate && ep.airDate > todayIso) {
    return { label: "Upcoming", role: "neutral" };
  }
  if (!ep.airDate && ep.representationFormats.length === 0) {
    return { label: "Unreleased", role: "neutral" };
  }
  if (ep.representationFormats.length === 0) {
    return { label: "Unavailable", role: "neutral" };
  }
  return { label: "Unwatched", role: "neutral" };
}

function initialsOf(name: string): string {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase() ?? "")
    .join("");
}

export function TvShowPage() {
  const { t } = useTranslation("tv");
  const { slug } = useParams<{ slug: string }>();
  const canManage = usePermission(PERMISSIONS.TV_WRITE);
  const { show, loading, error, reload, updateUserState } =
    useTvShowDetail(slug);

  const [activeTab, setActiveTab] = useState<TvTab>("episodes");
  const [selectedSeasonNumber, setSelectedSeasonNumber] = useState<
    number | null
  >(null);
  const [seasonDetail, setSeasonDetail] = useState<TvSeasonDetail | null>(null);
  const [seasonLoading, setSeasonLoading] = useState(false);

  const [orders, setOrders] = useState<TvEpisodeOrderPublic[]>([]);
  const [selectedOrderSlug, setSelectedOrderSlug] = useState<string>("default");
  const [orderEntries, setOrderEntries] = useState<TvEpisodeOrderEntryPublic[]>(
    [],
  );
  const [orderLoading, setOrderLoading] = useState(false);

  const [spoilerShield, setSpoilerShield] = useState(false);
  const [descExpanded, setDescExpanded] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [inWatchlist, setInWatchlist] = useState(false);
  const [inAcquisitionWishlist, setInAcquisitionWishlist] = useState(false);
  const [extras, setExtras] = useState<VideoExtraPublic[]>([]);
  const [physicalCopies, setPhysicalCopies] = useState<
    VideoPhysicalCopyPublic[]
  >([]);
  const [busy, setBusy] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  // Pick initial season (continueEpisode's season, or first non-special season, or first season)
  useEffect(() => {
    if (!show || show.seasons.length === 0) return;
    setSelectedSeasonNumber((prev) => {
      if (prev != null && show.seasons.some((s) => s.seasonNumber === prev)) {
        return prev;
      }
      if (show.continueEpisode) return show.continueEpisode.seasonNumber;
      const firstRegular = show.seasons.find((s) => s.seasonNumber > 0);
      return firstRegular?.seasonNumber ?? show.seasons[0]!.seasonNumber;
    });
  }, [show]);

  // Load selected season episodes
  const loadSeason = useCallback(async () => {
    if (!slug || selectedSeasonNumber == null) return;
    setSeasonLoading(true);
    try {
      const res = await api<{ data: TvSeasonDetail }>(
        `/tv/shows/${encodeURIComponent(slug)}/s/${selectedSeasonNumber}`,
      );
      setSeasonDetail(res.data);
    } catch {
      setSeasonDetail(null);
    } finally {
      setSeasonLoading(false);
    }
  }, [slug, selectedSeasonNumber]);

  useEffect(() => {
    void loadSeason();
  }, [loadSeason]);

  // Load supplementary show data (watchlist, orders, extras, physical copies)
  const loadShowExtras = useCallback(async () => {
    if (!show || !slug) return;
    try {
      const [plannedRes, ordersRes, extrasRes, physRes] = await Promise.all([
        api<{ data: PlannedItemPublic[] }>(`/planned?subjectType=show`),
        api<{ data: TvEpisodeOrderPublic[] }>(
          `/tv/shows/${encodeURIComponent(slug)}/orders`,
        ),
        api<{ data: VideoExtraPublic[] }>(`/video/show/${show.id}/extras`),
        api<{ data: VideoPhysicalCopyPublic[] }>(
          `/video/show/${show.id}/physical`,
        ),
      ]);
      const planned = plannedRes.data ?? [];
      setInWatchlist(
        planned.some((p) => p.subjectId === show.id && p.intent === "planned"),
      );
      setInAcquisitionWishlist(
        planned.some(
          (p) => p.subjectId === show.id && p.intent === "acquisition_wishlist",
        ),
      );
      setOrders(ordersRes.data ?? []);
      setExtras(extrasRes.data ?? []);
      setPhysicalCopies(physRes.data ?? []);
    } catch {
      // Supplementary panels should not block page display
    }
  }, [show, slug]);

  useEffect(() => {
    void loadShowExtras();
  }, [loadShowExtras]);

  // Load alternate episode order entries when switched
  useEffect(() => {
    if (!slug || selectedOrderSlug === "default") {
      setOrderEntries([]);
      return;
    }
    setOrderLoading(true);
    void api<{
      data: TvEpisodeOrderPublic & { entries: TvEpisodeOrderEntryPublic[] };
    }>(
      `/tv/shows/${encodeURIComponent(slug)}/orders/${encodeURIComponent(selectedOrderSlug)}`,
    )
      .then((res) => setOrderEntries(res.data.entries ?? []))
      .catch(() => setOrderEntries([]))
      .finally(() => setOrderLoading(false));
  }, [slug, selectedOrderSlug]);

  const seriesProgress = useMemo(() => {
    if (!show) return { watched: 0, total: 0, pct: 0 };
    const watched = show.seasonProgress.reduce(
      (sum, s) => sum + s.watchedCount,
      0,
    );
    const total = show.seasonProgress.reduce(
      (sum, s) => sum + s.totalEpisodes,
      0,
    );
    const pct = total > 0 ? Math.round((watched / total) * 100) : 0;
    return { watched, total, pct };
  }, [show]);

  if (loading) return <LoadingState />;
  if (error || !show || !slug) {
    return <ErrorState message={error ?? t("showNotFound")} />;
  }

  const continueEp = show.continueEpisode;
  const isInProgress =
    continueEp != null &&
    continueEp.progress != null &&
    continueEp.progress.positionSeconds > 0;
  const primaryCtaLabel = continueEp
    ? isInProgress
      ? `Continue S${String(continueEp.seasonNumber).padStart(2, "0")}E${String(continueEp.episodeNumber).padStart(2, "0")}`
      : `Next Up · S${String(continueEp.seasonNumber).padStart(2, "0")}E${String(continueEp.episodeNumber).padStart(2, "0")}`
    : null;

  const premiereYear = show.premiereDate?.slice(0, 4) ?? null;
  const longDescription = (show.description?.length ?? 0) > 360;
  const backdropSrc = show.coverFileId
    ? `/api/v1/files/${show.coverFileId}/content`
    : null;

  async function toggleFavorite() {
    const next = !show!.userState.favorite;
    await api(`/tv/shows/${show!.slug}/favorite`, {
      method: "PUT",
      body: JSON.stringify({ favorite: next }),
    });
    updateUserState({ favorite: next });
  }

  async function togglePlanned(intent: "planned" | "acquisition_wishlist") {
    setBusy(true);
    setStatusMessage(null);
    const active = intent === "planned" ? inWatchlist : inAcquisitionWishlist;
    try {
      if (active) {
        await api(`/planned/show/${show!.id}?intent=${intent}`, {
          method: "DELETE",
        });
      } else {
        await api(`/planned/show/${show!.id}`, {
          method: "PUT",
          body: JSON.stringify({ intent }),
        });
      }
      await loadShowExtras();
    } finally {
      setBusy(false);
    }
  }

  async function markShowWatched(unwatched: boolean) {
    setBusy(true);
    setMenuOpen(false);
    setStatusMessage(null);
    try {
      const res = await api<{ data: { affectedCount: number } }>(
        `/tv/shows/${encodeURIComponent(slug!)}/mark-watched`,
        { method: "POST", body: JSON.stringify({ unwatched }) },
      );
      setStatusMessage(
        unwatched
          ? `Reset progress for ${res.data.affectedCount} episodes`
          : `Marked ${res.data.affectedCount} episodes watched`,
      );
      reload();
      await loadSeason();
    } finally {
      setBusy(false);
    }
  }

  async function markSeasonWatched(seasonNum: number) {
    setBusy(true);
    setStatusMessage(null);
    try {
      const res = await api<{ data: { affectedCount: number } }>(
        `/tv/shows/${encodeURIComponent(slug!)}/seasons/${seasonNum}/mark-watched`,
        { method: "POST", body: JSON.stringify({ unwatched: false }) },
      );
      setStatusMessage(
        `Marked ${res.data.affectedCount} episodes in Season ${seasonNum} watched`,
      );
      reload();
      await loadSeason();
    } finally {
      setBusy(false);
    }
  }

  async function quickMarkEpisodeWatched(episodeId: string) {
    setBusy(true);
    setStatusMessage(null);
    try {
      await api(`/video/tv_episode/${episodeId}/watches`, {
        method: "POST",
        body: JSON.stringify({ source: "manual" }),
      });
      setStatusMessage("Episode marked watched");
      reload();
      await loadSeason();
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className={styles.page}>
      <section className={styles.heroCard} aria-label={show.title}>
        <div className={styles.backdropWrap}>
          {backdropSrc && (
            <img
              src={backdropSrc}
              alt=""
              className={styles.backdropImg}
              aria-hidden="true"
            />
          )}
          <div className={styles.backdropScrim} aria-hidden="true" />
          <Link to="/tv/browse" className={styles.heroBreadcrumb}>
            ← {t("backToLibrary")}
          </Link>
        </div>

        <div className={styles.heroBody}>
          <div className={styles.posterFrame}>
            <TvCover coverFileId={show.coverFileId} title={show.title} />
          </div>

          <div className={styles.heroMetaCol}>
            <div className={styles.titleRow}>
              <h1 className={styles.title}>{show.title}</h1>
            </div>
            {show.subtitle && <p className={styles.tagline}>{show.subtitle}</p>}

            <div className={styles.metaStrip}>
              {premiereYear && <span>{premiereYear}</span>}
              {show.contentRating && (
                <span className={styles.metaPill}>{show.contentRating}</span>
              )}
              {show.studio && (
                <span className={styles.metaDot}>{show.studio}</span>
              )}
              {show.seasons.length > 0 && (
                <span className={styles.metaDot}>
                  {show.seasons.length}{" "}
                  {show.seasons.length === 1 ? "Season" : "Seasons"}
                </span>
              )}
              {seriesProgress.total > 0 && (
                <span className={styles.metaDot}>
                  {seriesProgress.watched}/{seriesProgress.total} watched (
                  {seriesProgress.pct}%)
                </span>
              )}
            </div>

            {show.genres.length > 0 && (
              <div className={styles.metaStrip}>
                {show.genres.slice(0, 5).map((g) => (
                  <span key={g} className={styles.metaPill}>
                    {g}
                  </span>
                ))}
              </div>
            )}

            {statusMessage && (
              <div className={styles.statusToast} role="status">
                {statusMessage}
              </div>
            )}
          </div>

          <div className={styles.actionBar}>
            {continueEp && primaryCtaLabel && (
              <ButtonLink
                to={tvEpisodePath(
                  show.slug,
                  continueEp.seasonNumber,
                  continueEp.episodeNumber,
                )}
                variant="primary"
              >
                {primaryCtaLabel}
              </ButtonLink>
            )}

            <Button
              type="button"
              disabled={busy}
              onClick={() => void togglePlanned("planned")}
              aria-pressed={inWatchlist}
            >
              {inWatchlist ? "In Watchlist" : "Watchlist"}
            </Button>

            <Button
              type="button"
              onClick={() => void toggleFavorite()}
              aria-pressed={show.userState.favorite}
            >
              {show.userState.favorite ? "★ Favorited" : t("favorite")}
            </Button>

            <div className={styles.overflowWrap}>
              <Button
                type="button"
                aria-label="More show actions"
                aria-expanded={menuOpen}
                onClick={() => setMenuOpen((o) => !o)}
              >
                ···
              </Button>
              {menuOpen && (
                <div className={styles.overflowMenu} role="menu">
                  <button
                    type="button"
                    role="menuitem"
                    className={styles.overflowItem}
                    onClick={() => {
                      setMenuOpen(false);
                      void togglePlanned("acquisition_wishlist");
                    }}
                  >
                    <span>
                      {inAcquisitionWishlist
                        ? "Remove from Buy Wishlist"
                        : "Add to Buy Wishlist"}
                    </span>
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    className={styles.overflowItem}
                    onClick={() => void markShowWatched(false)}
                  >
                    <span>Mark Entire Show Watched</span>
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    className={styles.overflowItem}
                    onClick={() => void markShowWatched(true)}
                  >
                    <span>Reset Show Progress</span>
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>
      </section>

      <div
        className={styles.tabStrip}
        role="tablist"
        aria-label="Show sections"
      >
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === "episodes"}
          className={`${styles.tabBtn} ${activeTab === "episodes" ? styles.tabBtnActive : ""}`}
          onClick={() => setActiveTab("episodes")}
        >
          Episodes
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === "overview"}
          className={`${styles.tabBtn} ${activeTab === "overview" ? styles.tabBtnActive : ""}`}
          onClick={() => setActiveTab("overview")}
        >
          Overview &amp; Cast
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === "extras"}
          className={`${styles.tabBtn} ${activeTab === "extras" ? styles.tabBtnActive : ""}`}
          onClick={() => setActiveTab("extras")}
        >
          Extras &amp; Physical
          {extras.length + physicalCopies.length > 0
            ? ` (${extras.length + physicalCopies.length})`
            : ""}
        </button>
      </div>

      {activeTab === "episodes" && (
        <section className={styles.section} aria-label="Episodes">
          <div className={styles.seasonHeader}>
            <div
              className={styles.seasonPills}
              role="group"
              aria-label="Seasons"
            >
              {selectedOrderSlug === "default" &&
                show.seasons.map((season) => {
                  const prog = show.seasonProgress.find(
                    (p) => p.seasonNumber === season.seasonNumber,
                  );
                  const label =
                    season.seasonNumber === 0
                      ? season.title || "Specials"
                      : season.title ||
                        t("seasonLabel", { number: season.seasonNumber });
                  const active = selectedSeasonNumber === season.seasonNumber;
                  return (
                    <button
                      key={season.id}
                      type="button"
                      className={`${styles.seasonPill} ${active ? styles.seasonPillActive : ""}`}
                      onClick={() =>
                        setSelectedSeasonNumber(season.seasonNumber)
                      }
                      aria-pressed={active}
                    >
                      {label}
                      {prog && prog.totalEpisodes > 0
                        ? ` (${prog.watchedCount}/${prog.totalEpisodes})`
                        : ""}
                    </button>
                  );
                })}
            </div>

            <div className={styles.actionBar}>
              {orders.length > 0 && (
                <select
                  aria-label="Episode order"
                  className={styles.editionSelect}
                  value={selectedOrderSlug}
                  onChange={(e) => setSelectedOrderSlug(e.target.value)}
                >
                  <option value="default">Aired Order (Default)</option>
                  {orders.map((ord) => (
                    <option key={ord.id} value={ord.slug}>
                      {ord.name} ({ord.orderKind})
                    </option>
                  ))}
                </select>
              )}

              <Button
                type="button"
                aria-pressed={spoilerShield}
                onClick={() => setSpoilerShield((s) => !s)}
              >
                {spoilerShield ? "Spoiler Shield: On" : "Spoiler Shield"}
              </Button>

              {selectedOrderSlug === "default" &&
                selectedSeasonNumber != null && (
                  <Button
                    type="button"
                    disabled={busy}
                    onClick={() => void markSeasonWatched(selectedSeasonNumber)}
                  >
                    Mark Season Watched
                  </Button>
                )}
            </div>
          </div>

          {selectedOrderSlug !== "default" ? (
            orderLoading ? (
              <LoadingState />
            ) : orderEntries.length === 0 ? (
              <p className={styles.itemCardSub}>
                No episodes mapped in this alternate order.
              </p>
            ) : (
              <div className={styles.cardList}>
                {orderEntries.map((entry) => (
                  <div
                    key={`${entry.groupNumber}-${entry.position}-${entry.episodeId}`}
                    className={styles.episodeRow}
                  >
                    <div className={styles.episodeThumbWrap}>
                      <span>
                        G{entry.groupNumber} · #{entry.position}
                      </span>
                    </div>
                    <div className={styles.episodeInfo}>
                      <Link
                        to={tvEpisodePath(
                          show.slug,
                          entry.originalSeasonNumber,
                          entry.originalEpisodeNumber,
                        )}
                        className={styles.episodeTitleLink}
                      >
                        {entry.position}. {entry.episodeTitle}
                      </Link>
                      <div className={styles.metaStrip}>
                        <span>
                          Canonical S
                          {String(entry.originalSeasonNumber).padStart(2, "0")}E
                          {String(entry.originalEpisodeNumber).padStart(2, "0")}
                        </span>
                        {entry.groupTitle && (
                          <span className={styles.metaDot}>
                            {entry.groupTitle}
                          </span>
                        )}
                        {entry.airDate && (
                          <span className={styles.metaDot}>
                            {entry.airDate}
                          </span>
                        )}
                        {formatRuntime(entry.runtimeSeconds) && (
                          <span className={styles.metaDot}>
                            {formatRuntime(entry.runtimeSeconds)}
                          </span>
                        )}
                      </div>
                    </div>
                    <div className={styles.episodeActions}>
                      <ButtonLink
                        to={tvEpisodePath(
                          show.slug,
                          entry.originalSeasonNumber,
                          entry.originalEpisodeNumber,
                        )}
                      >
                        Open
                      </ButtonLink>
                    </div>
                  </div>
                ))}
              </div>
            )
          ) : seasonLoading ? (
            <LoadingState />
          ) : !seasonDetail || seasonDetail.episodes.length === 0 ? (
            <p className={styles.itemCardSub}>
              No episodes in this season yet.
            </p>
          ) : (
            <div className={styles.cardList}>
              {seasonDetail.episodes.map((ep) => {
                const badge = getEpisodeStatus(ep);
                const hideSpoilers = spoilerShield && !ep.completed;
                const runtime = formatRuntime(ep.runtimeSeconds);
                const epCode = `S${String(ep.seasonNumber).padStart(2, "0")}E${String(ep.episodeNumber).padStart(2, "0")}`;
                const playable = ep.representationFormats.length > 0;
                return (
                  <article key={ep.id} className={styles.episodeRow}>
                    <Link
                      to={tvEpisodePath(
                        show.slug,
                        ep.seasonNumber,
                        ep.episodeNumber,
                      )}
                      className={styles.episodeThumbWrap}
                    >
                      {ep.coverFileId ? (
                        <img
                          src={`/api/v1/files/${ep.coverFileId}/content`}
                          alt={`${epCode} ${ep.title}`}
                          className={`${styles.episodeThumbImg} ${hideSpoilers ? styles.spoilerBlurred : ""}`}
                          loading="lazy"
                        />
                      ) : (
                        <span>{epCode}</span>
                      )}
                    </Link>

                    <div className={styles.episodeInfo}>
                      <div className={styles.titleRow}>
                        <Link
                          to={tvEpisodePath(
                            show.slug,
                            ep.seasonNumber,
                            ep.episodeNumber,
                          )}
                          className={styles.episodeTitleLink}
                        >
                          {ep.episodeNumber}. {ep.title}
                        </Link>
                        <StatusIndicator
                          role={badge.role}
                          label={badge.label}
                        />
                      </div>

                      <div className={styles.metaStrip}>
                        <span>{epCode}</span>
                        {ep.airDate && (
                          <span className={styles.metaDot}>{ep.airDate}</span>
                        )}
                        {runtime && (
                          <span className={styles.metaDot}>{runtime}</span>
                        )}
                        {ep.representationFormats.length > 0 && (
                          <span className={styles.metaDot}>
                            {ep.representationFormats.join(", ").toUpperCase()}
                          </span>
                        )}
                      </div>

                      {ep.description && (
                        <p className={styles.episodeDesc}>
                          {hideSpoilers
                            ? "Description hidden by Spoiler Shield."
                            : ep.description}
                        </p>
                      )}
                    </div>

                    <div className={styles.episodeActions}>
                      <ButtonLink
                        to={tvEpisodePath(
                          show.slug,
                          ep.seasonNumber,
                          ep.episodeNumber,
                        )}
                        variant={playable ? "primary" : "default"}
                      >
                        {playable ? "Play" : "Details"}
                      </ButtonLink>
                      {!ep.completed && (
                        <Button
                          type="button"
                          disabled={busy}
                          onClick={() => void quickMarkEpisodeWatched(ep.id)}
                        >
                          Watched
                        </Button>
                      )}
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </section>
      )}

      {activeTab === "overview" && (
        <div className={styles.twoColGrid}>
          <div className={styles.section}>
            <div>
              <h2 className={styles.sectionTitle}>{t("description")}</h2>
              {show.description ? (
                <>
                  <p
                    className={`${styles.synopsis} ${!descExpanded && longDescription ? styles.synopsisClamped : ""}`}
                  >
                    {show.description}
                  </p>
                  {longDescription && (
                    <Button
                      type="button"
                      variant="default"
                      onClick={() => setDescExpanded((e) => !e)}
                    >
                      {descExpanded ? t("showLess") : t("showMore")}
                    </Button>
                  )}
                </>
              ) : (
                <p className={styles.itemCardSub}>{t("noDescription")}</p>
              )}
            </div>

            {show.credits.length > 0 && (
              <div className={styles.section}>
                <h2 className={styles.sectionTitle}>Cast &amp; Crew</h2>
                <div className={styles.castRail}>
                  {show.credits.map((credit) => (
                    <Link
                      key={credit.id}
                      to={`/people/${credit.personSlug}`}
                      className={styles.castCard}
                    >
                      <div className={styles.castAvatar}>
                        {initialsOf(credit.name)}
                      </div>
                      <span className={styles.castName}>{credit.name}</span>
                      <span className={styles.castRole}>
                        {credit.character ?? credit.role}
                      </span>
                    </Link>
                  ))}
                </div>
              </div>
            )}

            <div className={styles.section}>
              <ItemTags type="show" id={show.id} title={show.title} />
              <WorkShelfDiscovery subjectType="show" subjectId={show.id} />
              <RelatedMediaSection
                entityType="tv"
                entityId={show.id}
                entitySlug={show.slug}
                canManage={canManage}
              />
            </div>
          </div>

          <div className={styles.section}>
            <SubjectRatingControl
              subjectType="show"
              subjectId={show.id}
              moduleId="tv"
            />
          </div>
        </div>
      )}

      {activeTab === "extras" && (
        <div className={styles.twoColGrid}>
          <section className={styles.section}>
            <h2 className={styles.sectionTitle}>Extras &amp; Trailers</h2>
            {extras.length === 0 ? (
              <p className={styles.itemCardSub}>
                No trailers or supplementary extras attached yet.
              </p>
            ) : (
              <div className={styles.cardList}>
                {extras.map((ex) => (
                  <div key={ex.id} className={styles.itemCard}>
                    <div className={styles.itemCardMain}>
                      <span className={styles.itemCardTitle}>{ex.title}</span>
                      <span className={styles.itemCardSub}>
                        {ex.extraKind.replace(/_/g, " ")}
                        {formatRuntime(ex.runtimeSeconds)
                          ? ` · ${formatRuntime(ex.runtimeSeconds)}`
                          : ""}
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>

          <section className={styles.section}>
            <h2 className={styles.sectionTitle}>
              Physical Media &amp; Box Sets
            </h2>
            {physicalCopies.length === 0 ? (
              <p className={styles.itemCardSub}>
                No physical discs or box sets recorded for this series.
              </p>
            ) : (
              <div className={styles.cardList}>
                {physicalCopies.map((copy) => (
                  <div key={copy.id} className={styles.itemCard}>
                    <div className={styles.itemCardMain}>
                      <span className={styles.itemCardTitle}>
                        {copy.format?.replace(/_/g, " ").toUpperCase() ??
                          "DISC"}
                        {copy.edition ? ` — ${copy.edition}` : ""}
                      </span>
                      <span className={styles.itemCardSub}>
                        {[
                          copy.boxSetTitle,
                          copy.regionCode,
                          copy.location,
                          copy.condition,
                        ]
                          .filter(Boolean)
                          .join(" · ") || "Physical copy"}
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>
      )}
      <ManualProgressControl workType="show" workId={show.id} mediaType="tv" />
      <WorkJournalSection
        workType="show"
        workId={show.id}
        workTitle={show.title}
      />
      <WorkSocialContextSection workType="show" workId={show.id} />
    </div>
  );
}
