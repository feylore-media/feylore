import type { PodcastsService } from "./service.js";
import type { OperationalLogs } from "../jobs/operational-logs.js";

/** Re-sync subscribed feeds on worker startup and periodically. */
const FEED_SWEEP_INTERVAL_MS = 6 * 60 * 60 * 1000;

export function startPodcastFeedSweep(
  podcasts: PodcastsService,
  logs?: OperationalLogs,
): () => void {
  const run = () => {
    void podcasts.syncFeedsWithSubscribers().catch(() => {
      void logs?.record("error", "podcasts", "feed.sweep.failed");
    });
  };

  run();
  const timer = setInterval(run, FEED_SWEEP_INTERVAL_MS);
  return () => clearInterval(timer);
}
