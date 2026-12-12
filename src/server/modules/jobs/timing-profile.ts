/**
 * Job/worker timing knobs. Production defaults match historical hard-coded
 * values. Tests inject a profile through the harness — never as admin UI.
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
  pollingIntervalSeconds: 0.5,
  reconcileIntervalMs: 1000,
  leaseSeconds: 15,
  heartbeatIntervalMs: 1000,
  retryBackoffBaseSeconds: 2,
  retryBackoffMaxSeconds: 60,
};

/**
 * Conservative test profile: faster leases/reconcile without 1s races on
 * loaded CI hosts. pg-boss 10.x requires pollingIntervalSeconds >= 0.5
 * (attorney.js); do not go below that floor.
 */
export const TEST_JOB_TIMING: JobTimingProfile = {
  pollingIntervalSeconds: 0.5,
  reconcileIntervalMs: 250,
  // Upper end of the 2–5s conservative band; 3s raced fence/recovery tests on
  // loaded Windows hosts under parallel suites.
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
