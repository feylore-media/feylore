import { describe, expect, it, afterEach } from "vitest";
import {
  PRODUCTION_JOB_TIMING,
  TEST_JOB_TIMING,
  getJobTimingProfile,
  resetJobTimingProfile,
  setJobTimingProfile,
} from "../src/server/modules/jobs/timing-profile.js";

describe("job timing profile", () => {
  afterEach(() => {
    resetJobTimingProfile();
  });

  it("defaults to production idle-optimized timing and accepts test injection", () => {
    expect(getJobTimingProfile()).toEqual(PRODUCTION_JOB_TIMING);
    expect(PRODUCTION_JOB_TIMING.pollingIntervalSeconds).toBeGreaterThanOrEqual(
      5,
    );
    expect(PRODUCTION_JOB_TIMING.reconcileIntervalMs).toBeGreaterThanOrEqual(
      15_000,
    );
    setJobTimingProfile(TEST_JOB_TIMING);
    expect(getJobTimingProfile().leaseSeconds).toBe(5);
    expect(getJobTimingProfile().pollingIntervalSeconds).toBe(0.5);
  });
});
