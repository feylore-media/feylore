import { describe, expect, it } from "vitest";
import {
  STATS_WIDGET_CATALOG,
  filterPickerStatsWidgets,
  getCuratedStatsLayout,
  statsSurfaceLayoutSchema,
  type StatsDomainScope,
} from "../src/shared/stats-widgets";

describe("Stats 322-widget catalog & layout contract", () => {
  it("contains exactly 322 unique widgets matching the approved domain counts", () => {
    expect(STATS_WIDGET_CATALOG).toHaveLength(322);
    const ids = new Set(STATS_WIDGET_CATALOG.map((w) => w.id));
    expect(ids.size).toBe(322);

    const byDomain = (d: StatsDomainScope) =>
      STATS_WIDGET_CATALOG.filter((w) => w.domain === d).length;

    expect(byDomain("overview")).toBe(28);
    expect(byDomain("books")).toBe(50);
    expect(byDomain("audiobooks")).toBe(38);
    expect(byDomain("comics")).toBe(34);
    expect(byDomain("music")).toBe(46);
    expect(byDomain("movies")).toBe(40);
    expect(byDomain("tv")).toBe(34);
    expect(byDomain("podcasts")).toBe(30);
    expect(byDomain("live_tv")).toBe(22);
  });

  it("marks Live TV scheduled-vs-actual deferred and excludes unfinished widgets from picker", () => {
    const deferred = STATS_WIDGET_CATALOG.find(
      (w) => w.id === "stats.live_tv.scheduled-vs-actual",
    );
    expect(deferred).toBeDefined();
    expect(deferred?.status).toBe("deferred");
    expect(deferred?.availableInPicker).toBe(false);

    const domains: StatsDomainScope[] = [
      "overview",
      "books",
      "audiobooks",
      "comics",
      "music",
      "movies",
      "tv",
      "podcasts",
      "live_tv",
    ];
    for (const d of domains) {
      const picker = filterPickerStatsWidgets(d, "consumption");
      expect(
        picker.every((w) => w.availableInPicker && w.status !== "deferred"),
      ).toBe(true);
      const curated = getCuratedStatsLayout(d, "consumption");
      expect(statsSurfaceLayoutSchema.safeParse(curated).success).toBe(true);
    }
  });
});
