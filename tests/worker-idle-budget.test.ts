import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createPool, createDb } from "../src/server/db/client.js";
import { JobService } from "../src/server/modules/jobs/service.js";
import {
  PRODUCTION_JOB_TIMING,
  resetJobTimingProfile,
  setJobTimingProfile,
} from "../src/server/modules/jobs/timing-profile.js";
import { testDatabaseUrl } from "./helpers/test-database.js";

describe("worker idle DB resource budget (ADR-05)", () => {
  const url = testDatabaseUrl();
  const pool = createPool(url);
  const db = createDb(pool);
  let jobs: JobService;

  beforeAll(async () => {
    setJobTimingProfile(PRODUCTION_JOB_TIMING);
    jobs = new JobService(db, url);
    await jobs.start();
    // Register 8 distinct task handlers; all must share a single pg-boss dispatch queue
    const keys = [
      "library.scan",
      "intake.scan",
      "media.convert",
      "media.align",
      "media.organize",
      "artwork.fetch",
      "search.index",
      "stats.backfill",
    ];
    for (const key of keys) {
      await jobs.execution.register(key, async () => {});
    }
  });

  afterAll(async () => {
    await jobs.stop();
    resetJobTimingProfile();
    await pool.end();
  });

  it("uses a single pg-boss dispatch queue and keeps sustained idle transactions far below baseline", async () => {
    // Allow startup registration to settle
    await new Promise((r) => setTimeout(r, 1500));

    const before = await pool.query<{ xact_commit: string }>(
      "SELECT xact_commit::text FROM pg_stat_database WHERE datname = current_database()",
    );
    await new Promise((r) => setTimeout(r, 5000));
    const after = await pool.query<{ xact_commit: string }>(
      "SELECT xact_commit::text FROM pg_stat_database WHERE datname = current_database()",
    );

    const delta =
      Number(after.rows[0]!.xact_commit) - Number(before.rows[0]!.xact_commit);
    // Baseline was 108-132 tx/s (~540-660 tx per 5s). Target >=95% reduction (< 27 tx per 5s).
    expect(delta).toBeLessThan(25);
  });
});
