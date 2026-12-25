/**
 * Job/worker timing knobs.
 * Production defaults follow ADR-05 idle resource budgets:
 * - Single pg-boss dispatch queue polled every 10s (plus instant LISTEN/NOTIFY wakeup)
 * - Bounded reconciliation every 20s (well within 30s worker staleness window)
 * - Sustained idle DB transaction rate well below 1 tx/s.
 */
export type JobTimingProfile = {
  /** pg-boss work polling interval in seconds. */
  pollingIntervalSeconds: number;
  /** Reconcile / replenish timer interval in milliseconds. */
  reconcileIntervalMs: number;
  /** Job execution lease duration in seconds. */
  leaseSeconds: number;
  /** Lease heartbeat renew interval in milliseconds. */
  heartbeatIntervalMs: number;
  /** Base seconds for progressive retry eligibility backoff. */
  retryBackoffBaseSeconds: number;
  /** Cap seconds for retry eligibility backoff. */
  retryBackoffMaxSeconds: number;
};

export const PRODUCTION_JOB_TIMING: JobTimingProfile = {
  pollingIntervalSeconds: 10,
  reconcileIntervalMs: 20_000,
  leaseSeconds: 15,
  heartbeatIntervalMs: 5_000,
  retryBackoffBaseSeconds: 2,
  retryBackoffMaxSeconds: 60,
};

/**
 * Conservative test profile: fast pickup & leases for deterministic integration tests.
 * pg-boss 10.x requires pollingIntervalSeconds >= 0.5.
 */
export const TEST_JOB_TIMING: JobTimingProfile = {
  pollingIntervalSeconds: 0.5,
  reconcileIntervalMs: 250,
  leaseSeconds: 5,
  heartbeatIntervalMs: 200,
  retryBackoffBaseSeconds: 0.05,
  retryBackoffMaxSeconds: 0.25,
};

let activeProfile: JobTimingProfile = PRODUCTION_JOB_TIMING;

export function getJobTimingProfile(): JobTimingProfile {
  return activeProfile;
}

export function setJobTimingProfile(profile: JobTimingProfile): void {
  activeProfile = profile;
}

export function resetJobTimingProfile(): void {
  activeProfile = PRODUCTION_JOB_TIMING;
}

/** Apply test profile when NODE_ENV=test unless explicitly disabled. */
export function applyDefaultTestTimingProfile(): void {
  if (
    process.env.NODE_ENV === "test" &&
    process.env.FEYLORE_JOB_TIMING !== "production"
  ) {
    activeProfile = TEST_JOB_TIMING;
  }
}
