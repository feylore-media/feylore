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

import {
  shouldRetire,
  podcastOptions,
} from "../../src/web/downloads/podcastPolicy";
it("keeps cleanup scoped to the account and protects playback, pending sync and manual saves", () => {
  expect(podcastOptions("a", "show")).not.toBe(podcastOptions("b", "show"));
  const options = {
    slug: "test",
    limit: 3,
    background: true,
    trim: true,
    removePlayed: false,
  };
  const state = {
    automatic: true,
    ready: true,
    outdated: true,
    played: false,
    pending: false,
    active: false,
  };
  expect(shouldRetire(options, state)).toBe(true);
  for (const change of [
    { automatic: false },
    { active: true },
    { pending: true },
    { ready: false },
    { outdated: false },
  ])
    expect(shouldRetire(options, { ...state, ...change })).toBe(false);
  expect(
    shouldRetire(
      { ...options, removePlayed: true, trim: false },
      { ...state, played: true, outdated: false },
    ),
  ).toBe(true);
  expect(shouldRetire({ ...options, limit: 0 }, state)).toBe(false);
});
