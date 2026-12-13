/**
 * Lightweight per-attempt timing accumulator.
 * Always-on coarse counters; detailed DB/lock sampling is opt-in.
 * Persist aggregates at existing checkpoint boundaries — no extra writes
 * per micro-operation.
 */
export type StageTimingBreakdown = {
  queueWaitMs?: number;
  executionMs: number;
  databaseMs: number;
  lockWaitMs: number;
  filesystemMs: number;
  externalProcessMs: number;
  recoveryWaitMs?: number;
  retryCount?: number;
  dispatchCount?: number;
  failureClass?: string;
  pgErrorCode?: string;
};

export type TimingBucket =
  "database" | "lockWait" | "filesystem" | "externalProcess";

export type TimingClock = { now(): number };

const DETAILED =
  process.env.FEYLORE_INGEST_TIMING_DETAIL === "1" ||
  process.env.FEYLORE_INGEST_TIMING_DETAIL === "true";

export class StageTimingAccumulator {
  private readonly clock: TimingClock;
  private started: number;
  private databaseMs = 0;
  private lockWaitMs = 0;
  private filesystemMs = 0;
  private externalProcessMs = 0;
  failureClass?: string;
  pgErrorCode?: string;
  queueWaitMs?: number;
  recoveryWaitMs?: number;
  retryCount?: number;
  dispatchCount?: number;

  constructor(clock: TimingClock = { now: () => Date.now() }) {
    this.clock = clock;
    this.started = clock.now();
  }

  async measure<T>(bucket: TimingBucket, work: () => Promise<T>): Promise<T> {
    if (bucket === "database" && !DETAILED) return work();
    if (bucket === "lockWait" && !DETAILED) return work();
    const t0 = this.clock.now();
    try {
      return await work();
    } finally {
      const elapsed = this.clock.now() - t0;
      if (bucket === "database") this.databaseMs += elapsed;
      else if (bucket === "lockWait") this.lockWaitMs += elapsed;
      else if (bucket === "filesystem") this.filesystemMs += elapsed;
      else this.externalProcessMs += elapsed;
    }
  }

  measureSync<T>(bucket: TimingBucket, work: () => T): T {
    if (bucket === "database" && !DETAILED) return work();
    if (bucket === "lockWait" && !DETAILED) return work();
    const t0 = this.clock.now();
    try {
      return work();
    } finally {
      const elapsed = this.clock.now() - t0;
      if (bucket === "database") this.databaseMs += elapsed;
      else if (bucket === "lockWait") this.lockWaitMs += elapsed;
      else if (bucket === "filesystem") this.filesystemMs += elapsed;
      else this.externalProcessMs += elapsed;
    }
  }

  snapshot(): StageTimingBreakdown {
    return {
      queueWaitMs: this.queueWaitMs,
      executionMs: this.clock.now() - this.started,
      databaseMs: this.databaseMs,
      lockWaitMs: this.lockWaitMs,
      filesystemMs: this.filesystemMs,
      externalProcessMs: this.externalProcessMs,
      recoveryWaitMs: this.recoveryWaitMs,
      retryCount: this.retryCount,
      dispatchCount: this.dispatchCount,
      failureClass: this.failureClass,
      pgErrorCode: this.pgErrorCode,
    };
  }

  /** Merge into a stage checkpoint object at existing write boundaries. */
  intoCheckpoint(checkpoint: Record<string, unknown>): Record<string, unknown> {
    return { ...checkpoint, timing: this.snapshot() };
  }
}
