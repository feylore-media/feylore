import { setTimeout as delay } from "node:timers/promises";

/**
 * Poll until predicate is true instead of fixed sleeps.
 * Prefer this in integration tests for observable state transitions.
 */
export async function waitFor(
  predicate: () => boolean | Promise<boolean>,
  options: { timeoutMs?: number; intervalMs?: number; message?: string } = {},
): Promise<void> {
  const timeoutMs = options.timeoutMs ?? 30_000;
  const intervalMs = options.intervalMs ?? 50;
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await predicate()) return;
    await delay(intervalMs);
  }
  throw new Error(options.message ?? "waitFor timed out");
}
