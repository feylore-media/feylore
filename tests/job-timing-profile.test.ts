import { describe, expect, it, afterEach } from "vitest";
import {
  PRODUCTION_JOB_TIMING,
  TEST_JOB_TIMING,
  getJobTimingProfile,
  resetJobTimingProfile,
  setJobTimingProfile,
} from "../src/server/modules/jobs/timing-profile.js";
import { StageTimingAccumulator } from "../src/server/modules/ingest/stage-timing.js";

describe("job timing profile", () => {
  afterEach(() => {
    resetJobTimingProfile();
  });

  it("defaults to production and accepts test injection", () => {
    expect(getJobTimingProfile()).toEqual(PRODUCTION_JOB_TIMING);
    setJobTimingProfile(TEST_JOB_TIMING);
    expect(getJobTimingProfile().leaseSeconds).toBe(5);
    expect(getJobTimingProfile().pollingIntervalSeconds).toBe(0.5);
  });
});

describe("stage timing accumulator", () => {
  it("always records execution and aggregated filesystem time", async () => {
    const timing = new StageTimingAccumulator();
    await timing.measure("filesystem", async () => {
      // Controlled increments: measure uses Date.now deltas; assert relationships
      // rather than wall-clock lower bounds that flake under load.
      await Promise.resolve();
    });
    const snap = timing.snapshot();
    expect(snap.filesystemMs).toBeGreaterThanOrEqual(0);
    expect(snap.executionMs).toBeGreaterThanOrEqual(snap.filesystemMs);
    expect(timing.intoCheckpoint({ ok: true }).timing).toMatchObject({
      filesystemMs: snap.filesystemMs,
    });
  });
});
