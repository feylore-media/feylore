import type { PodcastsService } from "../podcasts/service.js";
import type { OperationalLogs } from "../jobs/operational-logs.js";

/**
 * Shared publication feed sweep: checks at most once every 15 minutes
 * (matching ADR-05 idle-worker optimization) and only dispatches feeds whose
 * `next_fetch_at` is due, deduplicated across shared public feeds.
 */
const DUE_SWEEP_INTERVAL_MS = 15 * 60 * 1000;

export function startPublicationFeedSweep(
  podcasts: Pick<PodcastsService, "syncDueSubscribedFeeds">,
  logs?: OperationalLogs,
  comics = false,
): () => void {
  let running = false;
  const run = () => {
    if (running) return;
    running = true;
    void podcasts
      .syncDueSubscribedFeeds(20, comics)
      .catch(() => {
        void logs?.record("error", "podcasts", "feed.sweep.failed");
      })
      .finally(() => {
        running = false;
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
