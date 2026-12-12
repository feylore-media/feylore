import { describe, it, expect } from "vitest";
import {
  chapterStops,
  progressLocator,
  resumePoint,
} from "../../src/web/playback/timeline.js";

const parts = [
  { fileId: "a", url: "/api/v1/a", durationSeconds: 60 },
  { fileId: "b", url: "/api/v1/b", durationSeconds: 120 },
];

describe("multi-file progress", () => {
  it("round trips work-relative seconds, including a track boundary", () => {
    for (const seconds of [0, 20.75]) {
      const locator = progressLocator(parts, 1, seconds, 120, false);
      expect(locator).toEqual({
        kind: "playback",
        positionSeconds: 60 + seconds,
        durationSeconds: 180,
        completed: false,
      });
      expect(resumePoint(parts, locator)).toEqual({ index: 1, seconds });
    }
  });
  it("does not finish the work at an intermediate track boundary", () => {
    expect(progressLocator(parts, 0, 60, 60, false).completed).toBe(false);
    const complete = progressLocator(parts, 1, 119, 120, false);
    expect(complete.completed).toBe(true);
    expect(resumePoint(parts, complete)).toEqual({ index: 0, seconds: 0 });
  });
  it("retains file-local positions when lengths are missing or subsequently probed", () => {
    const unknown = [{ ...parts[0], durationSeconds: undefined }, parts[1]];
    const saved = progressLocator(unknown, 1, 30, 120, false);
    expect(saved.trackIndex).toBe(1);
    expect(resumePoint(parts, saved)).toEqual({ index: 1, seconds: 30 });
    expect(resumePoint([parts[0]], saved)).toEqual({ index: 0, seconds: 0 });
    expect(progressLocator(unknown, 1, 30, null, true).completed).toBe(true);
  });
  it("sorts, deduplicates, bounds and fills chapter stops without mutating the manifest", () => {
    const chapters = [
      { title: "Later", startSeconds: 22 },
      { title: "First", startSeconds: 10 },
      { title: "Duplicate", startSeconds: 10 },
      { title: "Outside", startSeconds: 61 },
    ];
    expect(chapterStops([{ ...parts[0], chapters }, parts[1]])).toEqual([
      { index: 0, seconds: 0, title: "" },
      { index: 0, seconds: 10, title: "First" },
      { index: 0, seconds: 22, title: "Later" },
      { index: 1, seconds: 0, title: "" },
    ]);
    expect(chapters[0].title).toBe("Later");
    expect(chapterStops([parts[0]])).toEqual([]);
  });
});

it("retains a position before a very short final track", () => {
  const tracks = [
    { ...parts[0], durationSeconds: 999 },
    { ...parts[1], durationSeconds: 1 },
  ];
  const saved = progressLocator(tracks, 0, 998, 999, false);
  expect(resumePoint(tracks, saved)).toEqual({ index: 0, seconds: 998 });
});
