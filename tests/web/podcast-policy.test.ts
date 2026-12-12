import { it, expect } from "vitest";
import { latestEpisodes } from "../../src/web/downloads/podcastPolicy";
const episodes = ["2026-01-01", "2026-01-03", "2026-01-02", undefined].map(
  (publishedAt, i) => ({
    id: String(i),
    slug: String(i),
    title: "test",
    prepareStatus: "ready" as const,
    publishedAt,
    unavailable: i === 1,
  }),
);
it("keeps auto-download off for disabled and unknown limits", () => {
  for (const value of [0, -1, 500, NaN])
    expect(latestEpisodes(episodes, value)).toEqual([]);
});
it("selects the newest available episodes and preserves list order", () => {
  expect(latestEpisodes(episodes, 1)).toEqual([episodes[2]]);
  expect(latestEpisodes(episodes, 3).map((e) => e.id)).toEqual(["2", "0", "3"]);
  expect(episodes[0]?.id).toBe("0");
});
