import type { PodcastsService } from "./service.js";
import type { OperationalLogs } from "../jobs/operational-logs.js";

/**
 * Due-time-driven podcast feed sweep: checks at most once every 15 minutes
 * (matching ADR-05 idle-worker optimization) and only dispatches feeds whose
 * `next_fetch_at` is due, deduplicated across shared public feeds.
 */
const DUE_SWEEP_INTERVAL_MS = 15 * 60 * 1000;

export function startPodcastFeedSweep(
  podcasts: PodcastsService,
  logs?: OperationalLogs,
): () => void {
  const run = () => {
    void podcasts.syncDueSubscribedFeeds(20).catch(() => {
      void logs?.record("error", "podcasts", "feed.sweep.failed");
    });
  };

  // Defer initial sweep slightly so server/worker boot isn't blocked
  const bootTimer = setTimeout(run, 10_000);
  const timer = setInterval(run, DUE_SWEEP_INTERVAL_MS);
  return () => {
    clearTimeout(bootTimer);
    clearInterval(timer);
  };
}
