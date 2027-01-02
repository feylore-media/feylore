import {
  Suspense,
  lazy,
  useCallback,
  useEffect,
  useMemo,
  useState,
} from "react";
import {
  Link,
  Navigate,
  useNavigate,
  useParams,
  useSearchParams,
} from "react-router";
import { useTranslation } from "react-i18next";
import {
  STATS_DOMAIN_META,
  formatAvgRuntime,
  formatStatsDuration,
  isStatsMediaType,
  type StatsCollectionOverview,
  type StatsDrilldownResponse,
  type StatsMediaType,
  type StatsRecapResponse,
  type StatsResponse,
} from "@shared/stats";
import { api } from "../../api";
import { useAuth } from "../../auth-context";
import { Button, Select } from "../../../components/primitives";
import { ErrorState, LoadingState } from "../../../components/states";
import {
  AreaLineChart,
  ArtworkMosaic,
  ChartFrame,
  DonutChart,
  HorizontalBarChart,
  RadarChart,
  TimeOfDayHeatmap,
  Treemap,
} from "../../../components/charts";
import { StatsNavShell } from "../../../components/stats/StatsNavShell";
import { Heatmap, MonthBars } from "./StatsCharts";
import { RangePicker } from "./RangePicker";
import styles from "./stats.module.css";

const StatsWidgetBoard = lazy(() =>
  import("./StatsWidgetBoard").then((m) => ({ default: m.StatsWidgetBoard })),
);

function isEmpty(data: StatsResponse): boolean {
  return (
    data.headline.totalCompleted === 0 &&
    data.rating.count === 0 &&
    data.headline.readingSeconds === 0 &&
    data.headline.activeDays === 0
  );
}

function shiftMonthRange(
  from: string | null,
  delta: number,
): { from: string; to: string } {
  const base = from ? new Date(`${from}T00:00:00Z`) : new Date();
  const target = new Date(
    Date.UTC(base.getUTCFullYear(), base.getUTCMonth() + delta, 1),
  );
  const start = new Date(
    Date.UTC(target.getUTCFullYear(), target.getUTCMonth(), 1),
  );
  const end = new Date(
    Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0),
  );
  return {
    from: start.toISOString().slice(0, 10),
    to: end.toISOString().slice(0, 10),
  };
}

export function StatsRedirect() {
  const { user, loading } = useAuth();
  if (loading) return <LoadingState />;
  if (!user) return <Navigate to="/login" replace />;
  return (
    <Navigate
      to={`/u/${encodeURIComponent(user.profileHandle || user.id)}/stats`}
      replace
    />
  );
}

export function StatsPage() {
  const { t } = useTranslation("stats");
  const { user: authUser } = useAuth();
  const { handle, domain } = useParams<{
    handle: string;
    domain?: string;
  }>();
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const [pickerOpen, setPickerOpen] = useState(false);
  const viewParam = searchParams.get("view");
  const viewMode: "stats" | "recap" | "collection" =
    viewParam === "recap"
      ? "recap"
      : viewParam === "collection"
        ? "collection"
        : "stats";
  const [data, setData] = useState<StatsResponse | null>(null);
  const [recap, setRecap] = useState<StatsRecapResponse | null>(null);
  const [collection, setCollection] = useState<StatsCollectionOverview | null>(
    null,
  );
  const [drilldown, setDrilldown] = useState<{
    label: string;
    res: StatsDrilldownResponse;
  } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  const domainValid = !domain || isStatsMediaType(domain);
  const mediaType: StatsMediaType | null =
    domain && isStatsMediaType(domain) ? domain : null;

  const genreParam = searchParams.get("genre");
  const moodParam = searchParams.get("mood");
  const themeParam = searchParams.get("theme");
  const countryParam = searchParams.get("country");
  const creatorParam = searchParams.get("creator");
  const kindParam = searchParams.get("consumptionKind") ?? "all";

  const buildQueryString = useCallback(
    (overrides: Record<string, string | null> = {}) => {
      const q = new URLSearchParams(searchParams);
      for (const [k, v] of Object.entries(overrides)) {
        if (!v || v === "all") q.delete(k);
        else q.set(k, v);
      }
      const s = q.toString();
      return s ? `?${s}` : "";
    },
    [searchParams],
  );

  const load = useCallback(async () => {
    if (!handle || !domainValid) return;
    setLoading(true);
    setError(null);
    try {
      const qs = buildQueryString();
      if (viewMode === "recap") {
        const res = await api<{ data: StatsRecapResponse }>(
          `/u/${encodeURIComponent(handle)}/stats/recap${qs}`,
        );
        setRecap(res.data);
      } else if (viewMode === "collection") {
        const res = await api<{ data: StatsCollectionOverview }>(
          `/u/${encodeURIComponent(handle)}/stats/collection`,
        );
        setCollection(res.data);
      }
      const res = await api<{ data: StatsResponse }>(
        `/u/${encodeURIComponent(handle)}/stats${mediaType ? `/${mediaType}` : ""}${qs}`,
      );
      setData(res.data);
    } catch (e) {
      setData(null);
      setError(e instanceof Error ? e.message : t("loadFailed"));
    } finally {
      setLoading(false);
    }
  }, [handle, domainValid, mediaType, viewMode, buildQueryString, t]);

  useEffect(() => {
    void load();
  }, [load]);

  const navigateWithParams = useCallback(
    (overrides: Record<string, string | null>, nextDomain = mediaType) => {
      const qs = buildQueryString(overrides);
      navigate(
        `/u/${encodeURIComponent(handle ?? "")}/stats${nextDomain ? `/${nextDomain}` : ""}${qs}`,
      );
    },
    [navigate, handle, mediaType, buildQueryString],
  );

  const applyRange = useCallback(
    (from: string | null, to: string | null) => {
      setPickerOpen(false);
      navigateWithParams({ from, to });
    },
    [navigateWithParams],
  );

  const openDrilldown = useCallback(
    async (label: string, extra: Record<string, string | number>) => {
      if (!handle) return;
      const q = new URLSearchParams(searchParams);
      if (mediaType) q.set("domain", mediaType);
      for (const [k, v] of Object.entries(extra)) {
        q.set(k, String(v));
      }
      const res = await api<{ data: StatsDrilldownResponse }>(
        `/u/${encodeURIComponent(handle)}/stats/works?${q.toString()}`,
      );
      setDrilldown({ label, res: res.data });
    },
    [handle, mediaType, searchParams],
  );

  const activeFilters = useMemo(() => {
    const list: Array<{ key: string; label: string; value: string }> = [];
    if (genreParam)
      list.push({ key: "genre", label: "Genre", value: genreParam });
    if (moodParam) list.push({ key: "mood", label: "Mood", value: moodParam });
    if (themeParam)
      list.push({ key: "theme", label: "Theme", value: themeParam });
    if (countryParam)
      list.push({ key: "country", label: "Country", value: countryParam });
    if (creatorParam)
      list.push({ key: "creator", label: "Creator", value: creatorParam });
    if (kindParam !== "all") {
      list.push({
        key: "consumptionKind",
        label: "Type",
        value: kindParam === "original" ? "First-time" : "Repeats",
      });
    }
    return list;
  }, [
    genreParam,
    moodParam,
    themeParam,
    countryParam,
    creatorParam,
    kindParam,
  ]);

  if (!handle) return null;

  if (!domainValid) {
    return (
      <div className={styles.page}>
        <p role="alert">{t("unknownDomain")}</p>
      </div>
    );
  }

  if (loading && !data) return <LoadingState />;
  if (error || !data) {
    return (
      <div className={styles.page}>
        <ErrorState
          message={error ?? t("loadFailed")}
          onRetry={() => void load()}
        />
      </div>
    );
  }

  const meta = mediaType ? STATS_DOMAIN_META[mediaType] : null;
  const heading = t("headingOwner", {
    name: data.profile.displayName,
    range: data.range.label,
  });
  const tabQuery = buildQueryString();
  const empty = isEmpty(data);
  const heatTotal = data.heatmap.reduce((sum, d) => sum + d.count, 0);
  const hasActivity = data.timeSeries.buckets.some(
    (b) => b.completed > 0 || b.sessions > 0 || b.plays > 0,
  );

  // Adaptive domain tabs: show only domains the user actually uses (plus current domain if routed directly)
  const activeDomains = data.media.map((m) => m.mediaType);
  const visibleDomains =
    mediaType && !activeDomains.includes(mediaType)
      ? [...activeDomains, mediaType]
      : activeDomains;

  return (
    <div className={styles.page}>
      <StatsNavShell active="stats" statsHandle={handle} />

      <div className={styles.masthead}>
        <div className={styles.mastheadRow}>
          <h1 className={styles.heading}>
            <button
              type="button"
              className={styles.headingButton}
              aria-haspopup="dialog"
              aria-expanded={pickerOpen}
              onClick={() => setPickerOpen((v) => !v)}
            >
              {heading}
              {meta ? ` · ${meta.plural}` : ""}
            </button>
          </h1>

          <div className={styles.quickNav}>
            <Button
              type="button"
              variant="subtle"
              size="sm"
              aria-label="Previous month"
              onClick={() => {
                const next = shiftMonthRange(data.range.from, -1);
                applyRange(next.from, next.to);
              }}
            >
              ‹ Prev
            </Button>
            <Button
              type="button"
              variant="subtle"
              size="sm"
              onClick={() => applyRange(null, null)}
            >
              This Month
            </Button>
            <Button
              type="button"
              variant="subtle"
              size="sm"
              aria-label="Next month"
              onClick={() => {
                const next = shiftMonthRange(data.range.from, 1);
                applyRange(next.from, next.to);
              }}
            >
              Next ›
            </Button>
            <Button
              type="button"
              variant={viewMode === "stats" ? "primary" : "subtle"}
              size="sm"
              onClick={() => navigateWithParams({ view: null })}
            >
              Consumption
            </Button>
            <Button
              type="button"
              variant={viewMode === "collection" ? "primary" : "subtle"}
              size="sm"
              onClick={() => navigateWithParams({ view: "collection" })}
            >
              Collection
            </Button>
            <Button
              type="button"
              variant={viewMode === "recap" ? "primary" : "subtle"}
              size="sm"
              onClick={() => navigateWithParams({ view: "recap" })}
            >
              Recap
            </Button>
          </div>
        </div>

        <RangePicker
          open={pickerOpen}
          initialFrom={data.range.from}
          initialTo={data.range.to}
          onApply={applyRange}
          onClose={() => setPickerOpen(false)}
        />
      </div>

      {/* Adaptive domain tabs */}
      <nav aria-label={t("tabsLabel")} className={styles.tabs}>
        <Link
          to={`/u/${encodeURIComponent(handle)}/stats${tabQuery}`}
          aria-current={!mediaType ? "page" : undefined}
        >
          {t("tabOverview")}
        </Link>
        {visibleDomains.map((mt) => (
          <Link
            key={mt}
            to={`/u/${encodeURIComponent(handle)}/stats/${mt}${tabQuery}`}
            aria-current={mediaType === mt ? "page" : undefined}
          >
            {STATS_DOMAIN_META[mt].plural}
          </Link>
        ))}
      </nav>

      {/* Filter bar */}
      <div className={styles.filterBar}>
        <Select
          aria-label="Consumption type"
          value={kindParam}
          onChange={(e) =>
            navigateWithParams({ consumptionKind: e.target.value })
          }
        >
          <option value="all">All Consumption</option>
          <option value="original">First-Time Only</option>
          <option value="repeat">Repeats / Rereads Only</option>
        </Select>
        {activeFilters.map((f) => (
          <button
            key={f.key}
            type="button"
            className={styles.filterChip}
            onClick={() => navigateWithParams({ [f.key]: null })}
          >
            {f.label}: {f.value} ✕
          </button>
        ))}
      </div>

      {/* Collection Ownership View */}
      {viewMode === "collection" && collection ? (
        <section aria-label="Collection ownership">
          <div className={styles.streakHero}>
            <div className={styles.streakCard}>
              <span className={styles.streakValue}>
                {collection.totalWorks}
              </span>
              <span className={styles.streakLabel}>
                Owned / Library Works (distinct from consumption)
              </span>
            </div>
          </div>
          {collection.byDomain.length > 0 ? (
            <ChartFrame title="Library Collection vs. Unconsumed">
              <HorizontalBarChart
                items={collection.byDomain.map((d) => ({
                  key: d.mediaType,
                  label: STATS_DOMAIN_META[d.mediaType].plural,
                  value: d.ownedCount,
                  displayValue: `${d.ownedCount} owned · ${d.unconsumedCount} unconsumed`,
                }))}
              />
            </ChartFrame>
          ) : (
            <p className={styles.muted}>No library items recorded yet.</p>
          )}
        </section>
      ) : null}

      {/* Recap View */}
      {viewMode === "recap" && recap ? (
        <section aria-label="Period recap">
          <div className={styles.streakHero}>
            <div className={styles.streakCard}>
              <span className={styles.streakValue}>{recap.totalCompleted}</span>
              <span className={styles.streakLabel}>
                Completed in {recap.range.label}
                {recap.previousPeriod
                  ? ` (prev: ${recap.previousPeriod.totalCompleted})`
                  : ""}
              </span>
            </div>
            <div className={styles.streakCard}>
              <span className={styles.streakValue}>{recap.activeDays}</span>
              <span className={styles.streakLabel}>Active Days</span>
            </div>
            <div className={styles.streakCard}>
              <span className={styles.streakValue}>
                {formatStatsDuration(recap.readingSeconds)}
              </span>
              <span className={styles.streakLabel}>Active Time</span>
            </div>
            <div className={styles.streakCard}>
              <span className={styles.streakValue}>
                {recap.earnedAchievements.length}
              </span>
              <span className={styles.streakLabel}>Achievements Earned</span>
            </div>
          </div>

          {recap.insights.length > 0 ? (
            <div className={styles.insightsList}>
              {recap.insights.map((ins) => (
                <div key={ins.id} className={styles.insightCard}>
                  {ins.text}
                </div>
              ))}
            </div>
          ) : null}

          {recap.mosaic.length > 0 ? (
            <ChartFrame title="Completed & Highlighted Artwork Mosaic">
              <ArtworkMosaic items={recap.mosaic} />
            </ChartFrame>
          ) : null}

          <div className={styles.chartsGrid}>
            {recap.topGenres.length > 0 ? (
              <ChartFrame title="Top Genres">
                <HorizontalBarChart
                  items={recap.topGenres.map((g) => ({
                    key: g.name,
                    label: g.name,
                    value: g.count,
                  }))}
                />
              </ChartFrame>
            ) : null}

            {recap.topCreators.length > 0 ? (
              <ChartFrame title="Top Creators">
                <HorizontalBarChart
                  items={recap.topCreators.map((c) => ({
                    key: `${c.role}:${c.name}`,
                    label: c.name,
                    value: c.count,
                  }))}
                />
              </ChartFrame>
            ) : null}

            {recap.completedChallenges.length > 0 ? (
              <ChartFrame title="Completed Challenges">
                <ul className={styles.barList}>
                  {recap.completedChallenges.map((ch) => (
                    <li key={ch.id}>
                      <Link to={`/challenges/${ch.id}`}>{ch.title}</Link>
                    </li>
                  ))}
                </ul>
              </ChartFrame>
            ) : null}

            {recap.earnedAchievements.length > 0 ? (
              <ChartFrame title="Earned Achievements">
                <ul className={styles.barList}>
                  {recap.earnedAchievements.map((a) => (
                    <li key={a.id}>
                      <strong>{a.name}</strong> (Tier {a.tier})
                    </li>
                  ))}
                </ul>
              </ChartFrame>
            ) : null}
          </div>
        </section>
      ) : null}

      {/* Main Stats View */}
      {viewMode === "stats" ? (
        <>
          {/* Streak & Monthly Summary Hero */}
          <section className={styles.streakHero} aria-label="Activity summary">
            <div className={styles.streakCard}>
              <span className={styles.streakValue}>
                {data.streaks?.currentOverallStreak ?? 0}d
              </span>
              <span className={styles.streakLabel}>Current Streak</span>
            </div>
            <div className={styles.streakCard}>
              <span className={styles.streakValue}>
                {data.streaks?.longestStreakInRange ?? 0}d
              </span>
              <span className={styles.streakLabel}>
                Longest Streak ({data.range.label})
              </span>
            </div>
            <div className={styles.streakCard}>
              <span className={styles.streakValue}>
                {data.headline.activeDays}
              </span>
              <span className={styles.streakLabel}>Active Days</span>
            </div>
            <div className={styles.streakCard}>
              <span className={styles.streakValue}>
                {data.headline.totalCompleted}
              </span>
              <span className={styles.streakLabel}>
                {meta ? meta.unit : "Completed Works"}
              </span>
            </div>
            {data.headline.readingSeconds > 0 ? (
              <div className={styles.streakCard}>
                <span className={styles.streakValue}>
                  {formatStatsDuration(data.headline.readingSeconds)}
                </span>
                <span className={styles.streakLabel}>Active Time</span>
              </div>
            ) : null}
          </section>

          {/* Domain-specific KPI strip when viewing a specific domain */}
          {mediaType === "books" && !empty ? (
            <div className={styles.streakHero} aria-label="Books breakdown">
              <div className={styles.streakCard}>
                <span className={styles.streakValue}>
                  {data.repeatSummary?.originalCount ??
                    data.headline.totalCompleted}
                </span>
                <span className={styles.streakLabel}>First-Time Reads</span>
              </div>
              <div className={styles.streakCard}>
                <span className={styles.streakValue}>
                  {data.repeatSummary?.repeatCount ?? 0}
                </span>
                <span className={styles.streakLabel}>Rereads</span>
              </div>
              {data.domainDetails?.pagesRead != null ? (
                <div className={styles.streakCard}>
                  <span className={styles.streakValue}>
                    {data.domainDetails.pagesRead}
                  </span>
                  <span className={styles.streakLabel}>Pages Read</span>
                </div>
              ) : null}
              {data.rating.avg != null ? (
                <div className={styles.streakCard}>
                  <span className={styles.streakValue}>
                    {data.rating.avg}/{data.rating.bucketSize}
                  </span>
                  <span className={styles.streakLabel}>
                    Average Rating ({data.rating.count})
                  </span>
                </div>
              ) : null}
            </div>
          ) : null}

          {mediaType === "music" && !empty ? (
            <div className={styles.streakHero} aria-label="Music breakdown">
              <div className={styles.streakCard}>
                <span className={styles.streakValue}>
                  {data.timeSeries.buckets.reduce(
                    (s, b) => s + b.sessions + b.plays,
                    0,
                  )}
                </span>
                <span className={styles.streakLabel}>
                  Listening Sessions &amp; Plays
                </span>
              </div>
              <div className={styles.streakCard}>
                <span className={styles.streakValue}>
                  {data.creators.length}
                </span>
                <span className={styles.streakLabel}>Artists Explored</span>
              </div>
              <div className={styles.streakCard}>
                <span className={styles.streakValue}>{data.genres.length}</span>
                <span className={styles.streakLabel}>Genres</span>
              </div>
            </div>
          ) : null}

          {mediaType === "movies" && !empty ? (
            <div className={styles.streakHero} aria-label="Movies breakdown">
              <div className={styles.streakCard}>
                <span className={styles.streakValue}>
                  {data.repeatSummary?.originalCount ??
                    data.headline.totalCompleted}
                </span>
                <span className={styles.streakLabel}>New Films Watched</span>
              </div>
              <div className={styles.streakCard}>
                <span className={styles.streakValue}>
                  {data.repeatSummary?.repeatCount ?? 0}
                </span>
                <span className={styles.streakLabel}>Rewatches</span>
              </div>
              {data.duration?.avgSeconds != null ? (
                <div className={styles.streakCard}>
                  <span className={styles.streakValue}>
                    {formatAvgRuntime(data.duration.avgSeconds)}
                  </span>
                  <span className={styles.streakLabel}>Average Runtime</span>
                </div>
              ) : null}
            </div>
          ) : null}

          {mediaType === "audiobooks" && !empty ? (
            <div
              className={styles.streakHero}
              aria-label="Audiobooks breakdown"
            >
              <div className={styles.streakCard}>
                <span className={styles.streakValue}>
                  {data.headline.totalCompleted}
                </span>
                <span className={styles.streakLabel}>Audiobooks Finished</span>
              </div>
              {data.domainDetails?.contentDurationSeconds != null ? (
                <div className={styles.streakCard}>
                  <span className={styles.streakValue}>
                    {formatStatsDuration(
                      data.domainDetails.contentDurationSeconds,
                    )}
                  </span>
                  <span className={styles.streakLabel}>Content Duration</span>
                </div>
              ) : null}
              {data.domainDetails?.avgPlaybackSpeed != null ? (
                <div className={styles.streakCard}>
                  <span className={styles.streakValue}>
                    {data.domainDetails.avgPlaybackSpeed}×
                  </span>
                  <span className={styles.streakLabel}>Avg Playback Speed</span>
                </div>
              ) : null}
            </div>
          ) : null}

          {empty ? (
            <div className={styles.empty}>
              <h2>{t(mediaType ? "emptyDomainTitle" : "emptyTitle")}</h2>
              <p>
                {mediaType
                  ? t("emptyDomainDetail", { domain: meta!.plural })
                  : t("emptyDetail")}
              </p>
            </div>
          ) : (
            <>
              {/* Grounded Conversational Insights */}
              {data.insights && data.insights.length > 0 ? (
                <div className={styles.insightsList}>
                  {data.insights.map((ins) => (
                    <div key={ins.id} className={styles.insightCard}>
                      {ins.text}
                    </div>
                  ))}
                </div>
              ) : null}

              {/* Contributing Works Drill-down Panel */}
              {drilldown ? (
                <section
                  className={styles.drilldownPanel}
                  aria-label={drilldown.label}
                >
                  <div className={styles.mastheadRow}>
                    <h2 style={{ margin: 0 }}>
                      {drilldown.label} ({drilldown.res.total})
                    </h2>
                    <Button
                      type="button"
                      variant="subtle"
                      size="sm"
                      onClick={() => setDrilldown(null)}
                    >
                      Close
                    </Button>
                  </div>
                  <ul className={styles.drilldownList}>
                    {drilldown.res.items.map((w) => (
                      <li
                        key={`${w.subjectType}:${w.subjectId}:${w.occurredAt}`}
                        className={styles.drilldownItem}
                      >
                        {w.href ? (
                          <Link to={w.href}>
                            <strong>{w.title}</strong>
                          </Link>
                        ) : (
                          <strong>{w.title}</strong>
                        )}
                        {w.subtitle ? (
                          <span className={styles.muted}>{w.subtitle}</span>
                        ) : null}
                        <span className={styles.muted}>
                          {w.occurredAt.slice(0, 10)}
                          {w.rating != null ? ` · ★ ${w.rating}` : ""}
                          {w.isRepeat ? " · Repeat" : ""}
                        </span>
                      </li>
                    ))}
                  </ul>
                </section>
              ) : null}

              <Suspense fallback={<LoadingState />}>
                <StatsWidgetBoard
                  domain={
                    !mediaType || mediaType === "ttrpg" ? "overview" : mediaType
                  }
                  view="consumption"
                  isOwner={Boolean(
                    authUser &&
                    (authUser.id === data.profile.id ||
                      authUser.profileHandle === handle),
                  )}
                  data={data}
                  onDrilldown={(params) => {
                    const label = Object.entries(params)
                      .filter(([, v]) => v != null)
                      .map(([k, v]) => `${k}: ${v}`)
                      .join(", ");
                    const normalized: Record<string, string | number> = {};
                    for (const [k, v] of Object.entries(params)) {
                      if (v != null) {
                        normalized[k] =
                          k === "year" || k === "ratingValue" ? Number(v) : v;
                      }
                    }
                    void openDrilldown(label || "Works", normalized);
                  }}
                />
              </Suspense>

              <div className={styles.chartsGrid}>
                {!mediaType && data.headline.domainCounts.length > 0 ? (
                  <ChartFrame
                    title="Media Domains"
                    note="Completed works by domain"
                  >
                    <DonutChart
                      slices={data.headline.domainCounts.map((d) => ({
                        key: d.mediaType,
                        label: STATS_DOMAIN_META[d.mediaType].plural,
                        value: d.count,
                      }))}
                      centerLabel={String(data.headline.totalCompleted)}
                    />
                  </ChartFrame>
                ) : null}

                {hasActivity ? (
                  <ChartFrame title={t("sectionActivity")}>
                    <AreaLineChart
                      points={data.timeSeries.buckets.map((b) => ({
                        label: b.key,
                        value: b.completed + b.plays,
                      }))}
                    />
                    <MonthBars
                      ticks={data.timeSeries.ticks}
                      buckets={data.timeSeries.buckets}
                      summary={t("sectionActivity")}
                    />
                  </ChartFrame>
                ) : null}

                {heatTotal > 0 ? (
                  <ChartFrame
                    title={t("sectionHeatmap")}
                    note={t("daysActive", { count: data.headline.activeDays })}
                  >
                    <Heatmap
                      days={data.heatmap}
                      dayLabel={(date, count) => `${date}: ${count}`}
                      summary={t("sectionHeatmap")}
                    />
                  </ChartFrame>
                ) : null}

                {data.timeOfDay && data.timeOfDay.some((c) => c.count > 0) ? (
                  <ChartFrame
                    title="Time-of-Day Habits"
                    note={`Timezone: ${data.timezone ?? "UTC"}`}
                  >
                    <TimeOfDayHeatmap cells={data.timeOfDay} />
                  </ChartFrame>
                ) : null}

                {data.genres.length > 0 ? (
                  <ChartFrame
                    title={t("sectionGenres")}
                    note="Overlapping tags; click to inspect works"
                  >
                    <HorizontalBarChart
                      items={data.genres.slice(0, 8).map((g) => ({
                        key: g.name,
                        label: g.name,
                        value: g.count,
                      }))}
                      onSelect={(item) =>
                        void openDrilldown(`Genre: ${item.label}`, {
                          genre: item.label,
                        })
                      }
                    />
                  </ChartFrame>
                ) : null}

                {data.creators.length > 0 ? (
                  <ChartFrame
                    title={t("sectionCreators")}
                    note="Click to inspect works"
                  >
                    <HorizontalBarChart
                      items={data.creators.slice(0, 8).map((c) => ({
                        key: `${c.role}:${c.name}`,
                        label: c.name,
                        value: c.count,
                      }))}
                      onSelect={(item) =>
                        void openDrilldown(`Creator: ${item.label}`, {
                          creator: item.label,
                        })
                      }
                    />
                  </ChartFrame>
                ) : null}

                {data.cawpileDimensions &&
                data.cawpileDimensions.length >= 3 ? (
                  <ChartFrame
                    title="Qualitative Rating Profile (CAWPILE)"
                    note="Average across advanced ratings"
                  >
                    <RadarChart
                      axes={data.cawpileDimensions.map((d) => ({
                        label: d.name,
                        value: d.avgScore,
                      }))}
                    />
                  </ChartFrame>
                ) : null}

                {data.experienceAttributes &&
                data.experienceAttributes.length > 0 ? (
                  <ChartFrame
                    title="Experience Attributes"
                    note="Descriptive only — independent of numerical ratings"
                  >
                    <HorizontalBarChart
                      items={data.experienceAttributes.map((a) => ({
                        key: a.key,
                        label: a.label,
                        value: a.avgValue,
                        displayValue: a.scaleMax
                          ? `${a.avgValue}/${a.scaleMax}`
                          : String(a.avgValue),
                      }))}
                    />
                  </ChartFrame>
                ) : null}

                {data.domainDetails?.formats &&
                data.domainDetails.formats.length > 0 ? (
                  <ChartFrame title="Formats">
                    <DonutChart
                      slices={data.domainDetails.formats.map((f) => ({
                        key: f.format,
                        label: f.format,
                        value: f.count,
                      }))}
                    />
                  </ChartFrame>
                ) : null}

                {data.domainDetails?.moods &&
                data.domainDetails.moods.length > 0 ? (
                  <ChartFrame title="Moods" note="Click to inspect works">
                    <Treemap
                      items={data.domainDetails.moods.slice(0, 10).map((m) => ({
                        key: m.name,
                        label: m.name,
                        value: m.count,
                      }))}
                      onSelect={(item) =>
                        void openDrilldown(`Mood: ${item.label}`, {
                          mood: item.label,
                        })
                      }
                    />
                  </ChartFrame>
                ) : null}

                {data.domainDetails?.countries &&
                data.domainDetails.countries.length > 0 ? (
                  <ChartFrame
                    title="Countries & Regions"
                    note="Click to inspect works"
                  >
                    <HorizontalBarChart
                      items={data.domainDetails.countries
                        .slice(0, 8)
                        .map((c) => ({
                          key: c.name,
                          label: c.name,
                          value: c.count,
                        }))}
                      onSelect={(item) =>
                        void openDrilldown(`Country: ${item.label}`, {
                          country: item.label,
                        })
                      }
                    />
                  </ChartFrame>
                ) : null}

                {data.releaseYears.length > 0 ? (
                  <ChartFrame
                    title={t("sectionReleaseYears")}
                    note="Click to inspect works"
                  >
                    <HorizontalBarChart
                      items={[...data.releaseYears]
                        .sort((a, b) => b.count - a.count)
                        .slice(0, 8)
                        .map((y) => ({
                          key: String(y.year),
                          label: String(y.year),
                          value: y.count,
                        }))}
                      onSelect={(item) =>
                        void openDrilldown(`Release Year: ${item.label}`, {
                          year: Number(item.label),
                        })
                      }
                    />
                  </ChartFrame>
                ) : null}
              </div>

              {mediaType && meta?.hasDuration && data.duration ? (
                <p className={styles.headlineMeta}>
                  {data.duration.avgSeconds != null
                    ? `${t("runtimeAverage", {
                        duration: formatAvgRuntime(data.duration.avgSeconds),
                      })} · `
                    : null}
                  {data.duration.totalSeconds != null
                    ? t("runtimeTotal", {
                        duration: formatStatsDuration(
                          data.duration.totalSeconds,
                        ),
                      })
                    : null}
                </p>
              ) : null}

              {data.highlights.length > 0 ? (
                <ChartFrame title={t("sectionHighlights")}>
                  <ArtworkMosaic items={data.highlights} />
                </ChartFrame>
              ) : null}
            </>
          )}
        </>
      ) : null}
    </div>
  );
}
