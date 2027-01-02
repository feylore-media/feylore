import { useCallback, useEffect, useMemo, useState } from "react";
import {
  filterPickerStatsWidgets,
  getCuratedStatsLayout,
  getStatsWidgetDefinition,
  type StatsDomainScope,
  type StatsLayoutItemConfig,
  type StatsLayoutItemDto,
  type StatsSurfaceLayoutDto,
  type StatsViewMode,
  type StatsWidgetCategory,
  type StatsWidgetDefinition,
} from "@shared/stats-widgets";
import {
  STATS_DOMAIN_META,
  formatAvgRuntime,
  formatStatsDuration,
  type StatsResponse,
} from "@shared/stats";
import { api } from "../../api";
import { Button, Input, Select } from "../../../components/primitives";
import {
  AreaLineChart,
  ArtworkMosaic,
  ChartFrame,
  ComparisonDeltaCard,
  DayOfWeekBars,
  DonutChart,
  HorizontalBarChart,
  ProgressRing,
  RadarChart,
  RadialClockChart,
  RecordHighlightStrip,
  ScatterTrendChart,
  TimeOfDayHeatmap,
  TimelineStrip,
  TraitDnaCard,
  TrajectoryChart,
  Treemap,
  VerticalHistogram,
  WorldChoroplethMap,
} from "../../../components/charts";
import { WidgetContainer } from "../../../widgets/WidgetContainer";
import { WidgetDragHandle, WidgetGrid } from "../../../widgets/WidgetGrid";
import { Heatmap, MonthBars } from "./StatsCharts";
import styles from "./stats.module.css";

function hasSignalData(
  requiredSignals: string[],
  data: StatsResponse,
): boolean {
  for (const sig of requiredSignals) {
    switch (sig) {
      case "streaks":
        if (
          (data.streaks?.currentOverallStreak ?? 0) === 0 &&
          (data.streaks?.longestStreakInRange ?? 0) === 0 &&
          (data.streaks?.domainStreaks.length ?? 0) === 0
        ) {
          return false;
        }
        break;
      case "activity":
        if (
          data.headline.activeDays === 0 &&
          data.headline.totalCompleted === 0 &&
          data.headline.readingSeconds === 0
        ) {
          return false;
        }
        break;
      case "calendar":
        if (data.heatmap.every((d) => d.count === 0)) return false;
        break;
      case "timeOfDay":
        if ((data.timeOfDay ?? []).every((c) => c.count === 0)) return false;
        break;
      case "sessions":
        if (data.headline.readingSeconds === 0) return false;
        break;
      case "timeSeries":
        if (
          data.timeSeries.buckets.every(
            (b) => b.completed === 0 && b.sessions === 0 && b.plays === 0,
          )
        ) {
          return false;
        }
        break;
      case "completed":
        if (data.headline.totalCompleted === 0) return false;
        break;
      case "genres":
        if (data.genres.length === 0) return false;
        break;
      case "creators":
        if (data.creators.length === 0) return false;
        break;
      case "moods":
        if ((data.domainDetails?.moods.length ?? 0) === 0) return false;
        break;
      case "themes":
        if ((data.domainDetails?.themes.length ?? 0) === 0) return false;
        break;
      case "countries":
        if ((data.domainDetails?.countries.length ?? 0) === 0) return false;
        break;
      case "ratings":
        if (data.rating.count === 0) return false;
        break;
      case "cawpile":
        if ((data.cawpileDimensions?.length ?? 0) === 0) return false;
        break;
      case "experienceAttributes":
        if ((data.experienceAttributes?.length ?? 0) === 0) return false;
        break;
      case "highlights":
        if (data.highlights.length === 0) return false;
        break;
      case "releaseYears":
        if (data.releaseYears.length === 0) return false;
        break;
      case "pages":
        if ((data.domainDetails?.pagesRead ?? 0) === 0) return false;
        break;
      case "formats":
        if ((data.domainDetails?.formats.length ?? 0) === 0) return false;
        break;
      case "narrators":
        if ((data.extended?.narrators.length ?? 0) === 0) return false;
        break;
      case "publishers":
        if ((data.extended?.publishers.length ?? 0) === 0) return false;
        break;
      case "languages":
        if ((data.extended?.languages.length ?? 0) === 0) return false;
        break;
      case "discoveries":
        if ((data.extended?.discoveries.length ?? 0) === 0) return false;
        break;
      case "trajectories":
        if ((data.extended?.trajectories.length ?? 0) === 0) return false;
        break;
      case "favorites":
        if ((data.extended?.favorites.length ?? 0) === 0) return false;
        break;
      case "goals":
        if ((data.extended?.goalsSummary.length ?? 0) === 0) return false;
        break;
      case "challenges":
        if ((data.extended?.challengesSummary.length ?? 0) === 0) return false;
        break;
      case "achievements":
        if ((data.extended?.achievementsSummary.length ?? 0) === 0) {
          return false;
        }
        break;
      case "collection":
        if ((data.extended?.collectionStatus.length ?? 0) === 0) return false;
        break;
      case "albums":
        if ((data.extended?.topAlbums.length ?? 0) === 0) return false;
        break;
      case "tracks":
        if ((data.extended?.topTracks.length ?? 0) === 0) return false;
        break;
      case "series":
        if ((data.extended?.topShows.length ?? 0) === 0) return false;
        break;
      case "plays":
        if (!data.extended?.playMetrics) return false;
        break;
      case "duration":
        if (!data.duration && (data.extended?.lengthBins.length ?? 0) === 0) {
          return false;
        }
        break;
      case "channels":
        if ((data.extended?.topChannels.length ?? 0) === 0) return false;
        break;
      default:
        break;
    }
  }
  return true;
}

function renderStatsWidgetBody(
  def: StatsWidgetDefinition,
  item: StatsLayoutItemDto,
  data: StatsResponse,
  onDrilldown: (params: Record<string, string | null>) => void,
) {
  const limit = item.config?.limit ?? 8;
  const slug = def.id.split(".").slice(2).join(".");

  if (slug === "current-streak") {
    return (
      <div className={styles.widgetKpi}>
        <strong className={styles.widgetKpiValue}>
          {data.streaks?.currentOverallStreak ?? 0} days
        </strong>
        <span className={styles.muted}>Active consecutive days</span>
      </div>
    );
  }
  if (slug === "longest-streak") {
    return (
      <div className={styles.widgetKpi}>
        <strong className={styles.widgetKpiValue}>
          {data.streaks?.longestStreakInRange ?? 0} days
        </strong>
        <span className={styles.muted}>Longest streak in range</span>
      </div>
    );
  }
  if (slug === "active-days") {
    return (
      <div className={styles.widgetKpi}>
        <strong className={styles.widgetKpiValue}>
          {data.headline.activeDays}
        </strong>
        <span className={styles.muted}>
          {formatStatsDuration(data.headline.readingSeconds)} active
        </span>
      </div>
    );
  }
  if (slug === "domain-streaks") {
    return (
      <HorizontalBarChart
        items={(data.streaks?.domainStreaks ?? [])
          .slice(0, limit)
          .map((ds) => ({
            key: ds.mediaType,
            label: STATS_DOMAIN_META[ds.mediaType].plural,
            value: ds.currentStreak,
            displayValue: `${ds.currentStreak}d (best ${ds.longestStreak}d)`,
          }))}
      />
    );
  }
  if (
    slug === "activity-calendar" ||
    slug === "session-activity" ||
    slug === "listening-activity" ||
    slug === "reading-activity" ||
    slug === "watching-activity" ||
    slug === "viewing-activity"
  ) {
    return (
      <Heatmap
        days={data.heatmap}
        dayLabel={(date, count) => `${date}: ${count}`}
        summary={def.title}
      />
    );
  }
  if (slug === "time-of-day-heatmap") {
    return <TimeOfDayHeatmap cells={data.timeOfDay ?? []} />;
  }
  if (slug === "time-balance") {
    const slices = data.headline.domainCounts.map((dc) => ({
      key: dc.mediaType,
      label: STATS_DOMAIN_META[dc.mediaType].plural,
      value: dc.count,
    }));
    return (
      <DonutChart
        slices={slices}
        centerLabel={String(data.headline.totalCompleted)}
      />
    );
  }
  if (
    slug === "monthly-activity-trend" ||
    slug === "monthly-reading-time" ||
    slug === "monthly-listening-time" ||
    slug === "monthly-watch-time" ||
    slug === "monthly-viewing-hours" ||
    slug === "listening-time-over-time" ||
    slug === "pages-over-time" ||
    slug === "books-finished-by-month" ||
    slug === "finished-by-month" ||
    slug === "films-watched-by-month" ||
    slug === "episodes-over-time" ||
    slug === "episodes-by-month" ||
    slug === "completed-by-domain"
  ) {
    if (slug === "monthly-activity-trend") {
      return (
        <AreaLineChart
          points={data.timeSeries.buckets.map((b) => ({
            label: b.key,
            value: b.completed + b.sessions,
          }))}
        />
      );
    }
    return (
      <MonthBars
        ticks={data.timeSeries.ticks}
        buckets={data.timeSeries.buckets}
        summary={def.title}
      />
    );
  }
  if (
    slug === "first-vs-repeat" ||
    slug === "first-vs-rereads" ||
    slug === "first-vs-relistens" ||
    slug === "first-vs-rewatches" ||
    slug === "repeat-episodes"
  ) {
    const r = data.repeatSummary;
    if (!r) return null;
    return (
      <DonutChart
        slices={[
          { key: "first", label: "First-time", value: r.originalCount },
          { key: "repeat", label: "Repeats", value: r.repeatCount },
        ]}
        centerLabel={String(r.originalCount + r.repeatCount)}
      />
    );
  }
  if (
    slug === "top-genres" ||
    slug === "reading-by-genre" ||
    slug === "listening-by-genre" ||
    slug === "comics-by-genre" ||
    slug === "movies-by-genre" ||
    slug === "tv-by-genre" ||
    slug === "podcast-topics" ||
    slug === "programming-categories"
  ) {
    return (
      <HorizontalBarChart
        items={data.genres.slice(0, limit).map((g) => ({
          key: g.name,
          label: g.name,
          value: g.count,
        }))}
        onSelect={(b) => onDrilldown({ genre: b.key })}
      />
    );
  }
  if (slug === "genre-treemap") {
    return (
      <Treemap
        items={data.genres.slice(0, limit).map((g) => ({
          key: g.name,
          label: g.name,
          value: g.count,
        }))}
      />
    );
  }
  if (
    slug === "top-creators" ||
    slug === "favorite-authors" ||
    slug === "top-authors" ||
    slug === "top-writers" ||
    slug === "top-artists" ||
    slug === "top-directors" ||
    slug === "top-hosts"
  ) {
    return (
      <HorizontalBarChart
        items={data.creators.slice(0, limit).map((c) => ({
          key: c.name,
          label: c.name,
          value: c.count,
        }))}
        onSelect={(b) => onDrilldown({ creator: b.key })}
      />
    );
  }
  if (
    slug === "mood-palette" ||
    slug === "reading-by-mood" ||
    slug === "listening-by-mood" ||
    slug === "comics-by-mood" ||
    slug === "movies-by-mood" ||
    slug === "tv-by-mood" ||
    slug === "podcast-moods" ||
    slug === "channel-moods"
  ) {
    return (
      <HorizontalBarChart
        items={(data.domainDetails?.moods ?? []).slice(0, limit).map((m) => ({
          key: m.name,
          label: m.name,
          value: m.count,
        }))}
        onSelect={(b) => onDrilldown({ mood: b.key })}
      />
    );
  }
  if (
    slug === "theme-explorer" ||
    slug === "reading-by-theme" ||
    slug === "listening-by-theme" ||
    slug === "comics-by-theme" ||
    slug === "movies-by-theme" ||
    slug === "tv-by-theme" ||
    slug === "podcast-themes" ||
    slug === "channel-themes"
  ) {
    return (
      <HorizontalBarChart
        items={(data.domainDetails?.themes ?? []).slice(0, limit).map((t) => ({
          key: t.name,
          label: t.name,
          value: t.count,
        }))}
        onSelect={(b) => onDrilldown({ theme: b.key })}
      />
    );
  }
  if (
    slug === "world-map" ||
    slug === "reading-world" ||
    slug === "music-world-map" ||
    slug === "cinema-world-map" ||
    slug === "countries"
  ) {
    return (
      <HorizontalBarChart
        items={(data.domainDetails?.countries ?? [])
          .slice(0, limit)
          .map((c) => ({
            key: c.name,
            label: c.name,
            value: c.count,
          }))}
        onSelect={(b) => onDrilldown({ country: b.key })}
      />
    );
  }
  if (slug === "rating-distribution" || slug === "personal-ratings") {
    return (
      <VerticalHistogram
        bins={data.rating.distribution.map((b) => ({
          key: String(b.value),
          label: `${b.value}`,
          value: b.count,
        }))}
        onSelect={(b) => onDrilldown({ ratingValue: b.key })}
      />
    );
  }
  if (slug === "cawpile-radar") {
    return (
      <RadarChart
        axes={(data.cawpileDimensions ?? []).map((d) => ({
          key: d.key,
          label: d.name,
          value: d.avgScore,
          max: 10,
        }))}
      />
    );
  }
  if (slug === "cawpile-dimensions") {
    return (
      <HorizontalBarChart
        items={(data.cawpileDimensions ?? []).map((d) => ({
          key: d.key,
          label: d.name,
          value: Math.round(d.avgScore * 10),
          displayValue: `${d.avgScore.toFixed(1)}/10`,
        }))}
      />
    );
  }
  if (slug === "experience-attributes") {
    return (
      <HorizontalBarChart
        items={(data.experienceAttributes ?? []).slice(0, limit).map((a) => ({
          key: a.key,
          label: a.label,
          value: a.count,
        }))}
      />
    );
  }
  if (
    slug === "highest-rated-artwork" ||
    slug === "completed-mosaic" ||
    slug === "poster-mosaic" ||
    slug === "show-artwork-mosaic"
  ) {
    return (
      <ArtworkMosaic
        items={data.highlights.slice(0, limit).map((h) => ({
          subjectId: h.subjectId,
          title: h.title,
          coverFileId: h.coverFileId,
          href: h.href,
        }))}
      />
    );
  }
  if (
    slug === "publication-decades" ||
    slug === "publication-periods" ||
    slug === "listening-eras" ||
    slug === "release-decades"
  ) {
    return (
      <VerticalHistogram
        bins={data.releaseYears.slice(0, limit).map((y) => ({
          key: String(y.year),
          label: String(y.year),
          value: y.count,
        }))}
        onSelect={(b) => onDrilldown({ year: b.key })}
      />
    );
  }
  if (
    slug === "reading-consistency" ||
    slug === "listening-consistency" ||
    slug === "listening-streak" ||
    slug === "watching-consistency" ||
    slug === "viewing-consistency"
  ) {
    return (
      <ProgressRing
        value={data.streaks?.currentOverallStreak ?? 0}
        max={Math.max(7, data.streaks?.longestStreakInRange || 7)}
        label={`${data.streaks?.currentOverallStreak ?? 0}d active streak`}
      />
    );
  }
  if (
    slug === "comic-format-mix" ||
    slug === "collection-formats" ||
    slug === "format-editions"
  ) {
    return (
      <DonutChart
        slices={(data.domainDetails?.formats ?? []).map((f) => ({
          key: f.format,
          label: f.format,
          value: f.count,
        }))}
      />
    );
  }
  if (
    data.duration &&
    data.duration.avgSeconds != null &&
    slug.includes("duration")
  ) {
    if (slug === "session-duration" || slug === "session-duration-histogram") {
      return (
        <VerticalHistogram
          bins={(data.extended?.sessionDurationBins ?? []).map((b) => ({
            key: b.key,
            label: b.label,
            value: b.count,
          }))}
          emptyLabel="Individual session durations unavailable for rolled-up ranges"
        />
      );
    }
    return (
      <div className={styles.widgetKpi}>
        <strong className={styles.widgetKpiValue}>
          {formatAvgRuntime(data.duration.avgSeconds)}
        </strong>
        <span className={styles.muted}>Average runtime</span>
      </div>
    );
  }
  const ext = data.extended;
  if (def.chartType === "radial-clock" && ext) {
    return (
      <RadialClockChart
        hours={ext.hourlyActivity.map((h) => ({
          hour: h.hour,
          value: h.count,
        }))}
      />
    );
  }
  if (def.chartType === "day-of-week" && ext) {
    return (
      <DayOfWeekBars
        days={ext.weekdayActivity.map((d) => ({
          dayIndex: d.dayIndex,
          label: d.label,
          value: d.count,
        }))}
      />
    );
  }
  if (def.chartType === "world-map") {
    return (
      <WorldChoroplethMap
        countries={data.domainDetails?.countries ?? []}
        onSelectCountry={(country) => onDrilldown({ country })}
      />
    );
  }
  if (def.chartType === "dna" && ext) {
    return (
      <TraitDnaCard
        traits={ext.dnaTraits.traits}
        sampleSize={ext.dnaTraits.sampleSize}
      />
    );
  }
  if (def.chartType === "trajectory" && ext) {
    return <TrajectoryChart points={ext.trajectories} />;
  }
  if (def.chartType === "timeline" && ext) {
    return <TimelineStrip entries={ext.discoveries.slice(0, limit)} />;
  }
  if (slug === "top-narrators" && ext) {
    return (
      <HorizontalBarChart
        items={ext.narrators.slice(0, limit).map((n) => ({
          key: n.name,
          label: n.name,
          value: n.count,
          displayValue:
            n.avgRating != null
              ? `${n.count} (★ ${n.avgRating})`
              : String(n.count),
        }))}
      />
    );
  }
  if (
    (slug === "favorite-publishers" ||
      slug === "publishers-imprints" ||
      slug === "studios-distributors") &&
    ext
  ) {
    return (
      <HorizontalBarChart
        items={ext.publishers.slice(0, limit).map((p) => ({
          key: p.name,
          label: p.name,
          value: p.count,
        }))}
      />
    );
  }
  if (
    (slug === "languages-read" ||
      slug === "languages" ||
      slug === "channel-languages") &&
    ext
  ) {
    return (
      <HorizontalBarChart
        items={ext.languages.slice(0, limit).map((l) => ({
          key: l.name,
          label: l.name,
          value: l.count,
        }))}
      />
    );
  }
  if (slug === "fiction-vs-nonfiction" && ext?.fictionVsNonfiction) {
    return (
      <DonutChart
        slices={[
          {
            key: "fiction",
            label: "Fiction",
            value: ext.fictionVsNonfiction.fiction,
          },
          {
            key: "nonfiction",
            label: "Nonfiction",
            value: ext.fictionVsNonfiction.nonfiction,
          },
        ]}
      />
    );
  }
  if (slug === "reading-speed" && ext?.readingSpeedPagesPerHour != null) {
    return (
      <div className={styles.widgetKpi}>
        <strong className={styles.widgetKpiValue}>
          {ext.readingSpeedPagesPerHour} p/hr
        </strong>
        <span className={styles.muted}>
          Based on works with reliable page counts
        </span>
      </div>
    );
  }
  if (slug === "concurrent-overlap" && ext?.concurrentOverlap) {
    const o = ext.concurrentOverlap;
    return (
      <ComparisonDeltaCard
        label="Unique wall-clock time"
        currentValue={formatStatsDuration(o.uniqueElapsedSeconds)}
        previousValue={formatStatsDuration(o.summedDomainSeconds)}
        baselineLabel="Summed domain durations"
        deltaText="Overlap-adjusted"
      />
    );
  }
  if (
    slug === "active-vs-content-time" &&
    data.duration?.totalSeconds != null
  ) {
    return (
      <ComparisonDeltaCard
        label="Active listening time"
        currentValue={formatStatsDuration(data.headline.readingSeconds)}
        previousValue={formatStatsDuration(data.duration.totalSeconds)}
        baselineLabel="Content duration"
        deltaText="Elapsed vs. content"
      />
    );
  }
  if (
    (slug === "book-length-distribution" ||
      slug === "length-distribution" ||
      slug === "runtime-distribution" ||
      slug === "episode-length-distribution") &&
    ext
  ) {
    return (
      <VerticalHistogram
        bins={ext.lengthBins.map((b) => ({
          key: b.key,
          label: b.label,
          value: b.count,
        }))}
      />
    );
  }
  if ((slug === "ratings-by-length" || slug === "ratings-by-runtime") && ext) {
    return (
      <ScatterTrendChart
        xLabel={
          def.domain === "books" || def.domain === "comics"
            ? "Pages"
            : "Minutes"
        }
        yLabel="Rating"
        points={ext.scatterRatingVsLength}
      />
    );
  }
  if (slug === "ratings-by-genre" && ext) {
    return (
      <HorizontalBarChart
        items={ext.ratingsByGenre.slice(0, limit).map((g) => ({
          key: g.name,
          label: g.name,
          value: Math.round(g.avgScore * 10),
          displayValue: `${g.avgScore.toFixed(1)} (${g.count})`,
        }))}
      />
    );
  }
  if (slug === "ratings-by-decade" && ext) {
    return (
      <HorizontalBarChart
        items={ext.ratingsByDecade.slice(0, limit).map((d) => ({
          key: d.decade,
          label: d.decade,
          value: Math.round(d.avgScore * 10),
          displayValue: `${d.avgScore.toFixed(1)} (${d.count})`,
        }))}
      />
    );
  }
  if (
    (slug === "ratings-by-director" || slug === "ratings-by-narrator") &&
    ext
  ) {
    return (
      <HorizontalBarChart
        items={ext.ratingsByCreator.slice(0, limit).map((c) => ({
          key: c.name,
          label: c.name,
          value: Math.round(c.avgScore * 10),
          displayValue: `${c.avgScore.toFixed(1)} (${c.count})`,
        }))}
      />
    );
  }
  if (slug === "rating-trends" && ext) {
    return (
      <AreaLineChart
        points={ext.ratingTrends.map((t) => ({
          label: t.label,
          value: t.avgScore,
        }))}
      />
    );
  }
  if (slug === "top-albums" && ext) {
    return (
      <ArtworkMosaic
        items={ext.topAlbums.slice(0, limit).map((a) => ({
          subjectId: a.key,
          title: a.title,
          coverFileId: a.coverFileId,
          href: a.href,
        }))}
      />
    );
  }
  if (slug === "top-tracks" && ext) {
    return (
      <HorizontalBarChart
        items={ext.topTracks.slice(0, limit).map((t) => ({
          key: t.key,
          label: t.title,
          value: t.count,
        }))}
      />
    );
  }
  if (slug === "top-shows" && ext) {
    return (
      <HorizontalBarChart
        items={ext.topShows.slice(0, limit).map((s) => ({
          key: s.key,
          label: s.title,
          value: s.count,
        }))}
      />
    );
  }
  if (
    (slug === "unique-vs-total-plays" || slug === "session-vs-plays") &&
    ext?.playMetrics
  ) {
    return (
      <ComparisonDeltaCard
        label="Track plays"
        currentValue={String(ext.playMetrics.totalPlays)}
        previousValue={String(ext.playMetrics.uniqueTracks)}
        baselineLabel="Unique tracks"
        deltaText={`${ext.playMetrics.repeatPlayCount} repeated`}
      />
    );
  }
  if (slug === "repeat-listening-rate" && ext?.playMetrics) {
    const unique = ext.playMetrics.uniqueTracks;
    const repeated = ext.playMetrics.repeatPlayCount;
    return (
      <DonutChart
        slices={[
          { key: "repeat", label: "Repeated tracks", value: repeated },
          {
            key: "single",
            label: "Single-play tracks",
            value: Math.max(0, unique - repeated),
          },
        ]}
        centerLabel={String(unique)}
      />
    );
  }
  if (
    (slug === "favorite-channels" || slug === "user-created-channels") &&
    ext
  ) {
    const list =
      slug === "user-created-channels"
        ? ext.topChannels.filter((c) => c.isUserCreated)
        : ext.topChannels;
    return (
      <HorizontalBarChart
        items={list.slice(0, limit).map((c) => ({
          key: c.key,
          label: c.title,
          value: Math.round(c.seconds / 60),
          displayValue: formatStatsDuration(c.seconds),
        }))}
      />
    );
  }
  if (slug === "live-vs-feylore-channels" && ext) {
    const feyloreSec = ext.topChannels
      .filter((c) => c.isUserCreated)
      .reduce((s, c) => s + c.seconds, 0);
    const extSec = ext.topChannels
      .filter((c) => !c.isUserCreated)
      .reduce((s, c) => s + c.seconds, 0);
    return (
      <DonutChart
        slices={[
          { key: "feylore", label: "Feylore Channels", value: feyloreSec },
          { key: "external", label: "External Live TV", value: extSec },
        ]}
      />
    );
  }
  if (slug === "video-vs-audio-channels" && ext) {
    const videoSec = ext.topChannels
      .filter((c) => c.mediaKind === "video")
      .reduce((s, c) => s + c.seconds, 0);
    const audioSec = ext.topChannels
      .filter((c) => c.mediaKind === "audio")
      .reduce((s, c) => s + c.seconds, 0);
    return (
      <DonutChart
        slices={[
          { key: "video", label: "Video Channels", value: videoSec },
          { key: "audio", label: "Audio Channels", value: audioSec },
        ]}
      />
    );
  }
  if (slug.startsWith("favorite-") && ext && ext.favorites.length > 0) {
    return (
      <ArtworkMosaic
        items={ext.favorites.slice(0, limit).map((f) => ({
          subjectId: f.subjectId,
          title: f.title,
          coverFileId: f.coverFileId,
          href: f.href,
        }))}
      />
    );
  }
  if (slug === "goal-progress" && ext) {
    return (
      <HorizontalBarChart
        items={ext.goalsSummary.slice(0, limit).map((g) => ({
          key: g.id,
          label: g.title,
          value: g.target,
          displayValue: `Target ${g.target}`,
        }))}
      />
    );
  }
  if (slug === "challenge-progress" && ext) {
    return (
      <HorizontalBarChart
        items={ext.challengesSummary.slice(0, limit).map((c) => ({
          key: c.id,
          label: c.title,
          value: c.total,
        }))}
      />
    );
  }
  if (slug === "achievement-collection" && ext) {
    return (
      <RecordHighlightStrip
        records={ext.achievementsSummary.slice(0, limit).map((a) => ({
          key: a.id,
          label: `Tier ${a.tier}`,
          value: a.name,
          detail: a.earnedAt.slice(0, 10),
        }))}
      />
    );
  }
  if (def.chartType === "records" && ext) {
    return <RecordHighlightStrip records={ext.records} />;
  }
  return (
    <ChartFrame title={item.config?.title ?? def.title}>
      <p className={styles.muted}>{def.description}</p>
    </ChartFrame>
  );
}

export function StatsWidgetBoard({
  domain,
  view,
  isOwner,
  data,
  onDrilldown,
}: {
  domain: StatsDomainScope;
  view: StatsViewMode;
  isOwner: boolean;
  data: StatsResponse;
  onDrilldown: (params: Record<string, string | null>) => void;
}) {
  const [layout, setLayout] = useState<StatsSurfaceLayoutDto>(() =>
    getCuratedStatsLayout(domain, view),
  );
  const [savedLayout, setSavedLayout] = useState<StatsSurfaceLayoutDto | null>(
    null,
  );
  const [editing, setEditing] = useState(false);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [pickerSearch, setPickerSearch] = useState("");
  const [pickerCategory, setPickerCategory] = useState<
    StatsWidgetCategory | "all"
  >("all");
  const [configuringId, setConfiguringId] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const loadLayout = useCallback(async () => {
    if (!isOwner) {
      const curated = getCuratedStatsLayout(domain, view);
      setLayout(curated);
      setSavedLayout(curated);
      return;
    }
    try {
      const res = await api<{
        data: { layout: StatsSurfaceLayoutDto; source: "server" | "default" };
      }>(
        `/stats/layout?domain=${encodeURIComponent(domain)}&view=${encodeURIComponent(view)}`,
      );
      setLayout(res.data.layout);
      setSavedLayout(res.data.layout);
    } catch {
      const curated = getCuratedStatsLayout(domain, view);
      setLayout(curated);
      setSavedLayout(curated);
    }
  }, [domain, view, isOwner]);

  useEffect(() => {
    void loadLayout();
  }, [loadLayout]);

  const pickerResults = useMemo(
    () => filterPickerStatsWidgets(domain, view, pickerSearch, pickerCategory),
    [domain, view, pickerSearch, pickerCategory],
  );

  // Auto-suppress unavailable widgets when not editing so zero empty grid spaces remain
  const effectiveLayout = useMemo<StatsSurfaceLayoutDto>(() => {
    if (editing) return layout;
    const visibleItems = layout.items.filter((item) => {
      const def = getStatsWidgetDefinition(item.definitionId);
      if (!def || def.status === "deferred" || !def.availableInPicker) {
        return false;
      }
      return hasSignalData(def.requiredSignals, data);
    });
    return { ...layout, items: visibleItems };
  }, [layout, editing, data]);

  const handleAddWidget = (def: StatsWidgetDefinition) => {
    if (
      !def.allowMultiple &&
      layout.items.some((i) => i.definitionId === def.id)
    ) {
      return;
    }
    const nextIndex =
      layout.items.filter((i) => i.definitionId === def.id).length + 1;
    const maxY = layout.items.reduce((m, i) => Math.max(m, i.y + i.h), 0);
    const nextItem: StatsLayoutItemDto = {
      id: `${def.id}::${nextIndex}-${Date.now().toString(36)}`,
      definitionId: def.id,
      x: 0,
      y: maxY,
      w: def.defaultSize.w,
      h: def.defaultSize.h,
      minW: def.minSize.w,
      minH: def.minSize.h,
    };
    setLayout((prev) => ({ ...prev, items: [...prev.items, nextItem] }));
  };

  const handleRemoveItem = (id: string) => {
    setLayout((prev) => ({
      ...prev,
      items: prev.items.filter((i) => i.id !== id),
    }));
  };

  const handleUpdateConfig = (id: string, patch: StatsLayoutItemConfig) => {
    setLayout((prev) => ({
      ...prev,
      items: prev.items.map((i) =>
        i.id === id ? { ...i, config: { ...(i.config ?? {}), ...patch } } : i,
      ),
    }));
  };

  const handleSave = async () => {
    setSaving(true);
    try {
      const res = await api<{
        data: { layout: StatsSurfaceLayoutDto };
      }>("/stats/layout", {
        method: "PUT",
        body: JSON.stringify({ layout }),
      });
      setLayout(res.data.layout);
      setSavedLayout(res.data.layout);
      setEditing(false);
      setPickerOpen(false);
    } finally {
      setSaving(false);
    }
  };

  const handleReset = async () => {
    setSaving(true);
    try {
      const res = await api<{
        data: { layout: StatsSurfaceLayoutDto };
      }>(
        `/stats/layout?domain=${encodeURIComponent(domain)}&view=${encodeURIComponent(view)}`,
        { method: "DELETE" },
      );
      setLayout(res.data.layout);
      setSavedLayout(res.data.layout);
      setEditing(false);
      setPickerOpen(false);
    } finally {
      setSaving(false);
    }
  };

  return (
    <section
      className={styles.boardSection}
      aria-label="Customizable stats widgets"
    >
      {isOwner ? (
        <div className={styles.boardToolbar}>
          <div className={styles.boardToolbarLeft}>
            {editing ? (
              <span className={styles.muted}>
                {effectiveLayout.items.length} widgets · drag or resize to
                customize
              </span>
            ) : null}
          </div>
          <div className={styles.boardToolbarActions}>
            {editing ? (
              <>
                <Button
                  type="button"
                  size="sm"
                  variant="subtle"
                  onClick={() => setPickerOpen((v) => !v)}
                >
                  {pickerOpen ? "Hide widget picker" : "Add widget"}
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="subtle"
                  disabled={saving}
                  onClick={() => void handleReset()}
                >
                  Reset default
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="subtle"
                  disabled={saving}
                  onClick={() => {
                    if (savedLayout) setLayout(savedLayout);
                    setEditing(false);
                    setPickerOpen(false);
                  }}
                >
                  Cancel
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="primary"
                  disabled={saving}
                  onClick={() => void handleSave()}
                >
                  {saving ? "Saving..." : "Save layout"}
                </Button>
              </>
            ) : (
              <Button
                type="button"
                size="sm"
                variant="subtle"
                onClick={() => setEditing(true)}
              >
                Customize layout
              </Button>
            )}
          </div>
        </div>
      ) : null}

      {editing && pickerOpen ? (
        <div
          className={styles.pickerDrawer}
          role="region"
          aria-label="Stats widget picker"
        >
          <div className={styles.pickerControls}>
            <Input
              type="search"
              placeholder="Search widgets by name or metric..."
              value={pickerSearch}
              onChange={(e) => setPickerSearch(e.target.value)}
            />
            <Select
              aria-label="Widget category"
              value={pickerCategory}
              onChange={(e) =>
                setPickerCategory(e.target.value as StatsWidgetCategory | "all")
              }
            >
              <option value="all">All categories</option>
              <option value="activity">Activity & habits</option>
              <option value="completion">Completion & collection</option>
              <option value="ratings">Ratings & enjoyment</option>
              <option value="taste">Taste & discovery</option>
              <option value="milestones">Milestones & progress</option>
            </Select>
          </div>
          <div className={styles.pickerGrid}>
            {pickerResults.map((def) => {
              const alreadyAdded = layout.items.some(
                (i) => i.definitionId === def.id,
              );
              const disabled = !def.allowMultiple && alreadyAdded;
              return (
                <div key={def.id} className={styles.pickerCard}>
                  <div className={styles.pickerCardHeader}>
                    <strong>{def.title}</strong>
                    <span className={styles.pickerBadge}>{def.chartType}</span>
                  </div>
                  <p className={styles.muted}>{def.description}</p>
                  <Button
                    type="button"
                    size="sm"
                    variant="subtle"
                    disabled={disabled}
                    onClick={() => handleAddWidget(def)}
                  >
                    {disabled ? "Added" : "Add widget"}
                  </Button>
                </div>
              );
            })}
            {pickerResults.length === 0 ? (
              <p className={styles.muted}>
                No matching ready widgets in this view.
              </p>
            ) : null}
          </div>
        </div>
      ) : null}

      <WidgetGrid
        items={effectiveLayout}
        editing={editing}
        onLayoutChange={(next: StatsSurfaceLayoutDto) => setLayout(next)}
        rowHeight={44}
      >
        {effectiveLayout.items.map((item) => {
          const def = getStatsWidgetDefinition(item.definitionId);
          if (!def) return null;
          const title = item.config?.title ?? def.title;
          const hasData = hasSignalData(def.requiredSignals, data);
          const isConfigOpen = configuringId === item.id;
          return (
            <div key={item.id} className={styles.gridWidgetWrap}>
              <WidgetDragHandle visible={editing} />
              <WidgetContainer title={title} editing={editing}>
                {editing ? (
                  <div
                    className={styles.boardToolbarActions}
                    style={{ marginBottom: "var(--space-2)" }}
                  >
                    <Button
                      type="button"
                      size="sm"
                      variant="subtle"
                      onClick={() =>
                        setConfiguringId((prev) =>
                          prev === item.id ? null : item.id,
                        )
                      }
                    >
                      {isConfigOpen ? "Done" : "Configure"}
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="subtle"
                      onClick={() => handleRemoveItem(item.id)}
                    >
                      Remove
                    </Button>
                  </div>
                ) : null}
                {editing && isConfigOpen ? (
                  <div className={styles.widgetConfigPanel}>
                    <Input
                      aria-label="Custom widget title"
                      placeholder={def.title}
                      value={item.config?.title ?? ""}
                      onChange={(e) =>
                        handleUpdateConfig(item.id, {
                          title: e.target.value || undefined,
                        })
                      }
                    />
                    <Select
                      aria-label="Item limit"
                      value={String(item.config?.limit ?? 8)}
                      onChange={(e) =>
                        handleUpdateConfig(item.id, {
                          limit: Number(e.target.value),
                        })
                      }
                    >
                      <option value="5">Top 5</option>
                      <option value="8">Top 8</option>
                      <option value="12">Top 12</option>
                      <option value="20">Top 20</option>
                    </Select>
                  </div>
                ) : null}
                {hasData ? (
                  renderStatsWidgetBody(def, item, data, onDrilldown)
                ) : (
                  <p className={styles.muted}>
                    Auto-hidden when no data exists in the selected period.
                  </p>
                )}
              </WidgetContainer>
            </div>
          );
        })}
      </WidgetGrid>
    </section>
  );
}
