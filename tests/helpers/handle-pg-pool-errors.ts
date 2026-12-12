/**
 * pg-boss (and any other direct `new pg.Pool`) does not go through createPool.
 * Idle clients emit unhandled `error` when global teardown runs
 * `DROP DATABASE … WITH (FORCE)`, which crashes the worker after tests pass.
 *
 * Must load before JobService / other pool users (first Vitest setupFile).
 */
import pg from "pg";

const OriginalPool = pg.Pool;

type MarkedPool = pg.Pool & { __feyloreIdleErrorHandled?: boolean };

function attachIdleErrorHandler(pool: pg.Pool): void {
  const marked = pool as MarkedPool;
  if (marked.__feyloreIdleErrorHandled) return;
  marked.__feyloreIdleErrorHandled = true;
  pool.on("error", () => {
    // Intentionally empty: disconnect during teardown is expected.
  });
}

class HandledPool extends OriginalPool {
  constructor(config?: ConstructorParameters<typeof OriginalPool>[0]) {
    super(config);
    attachIdleErrorHandler(this);
  }
}

Object.defineProperty(pg, "Pool", {
  configurable: true,
  writable: true,
  value: HandledPool,
});
