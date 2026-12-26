import type { OperationalLogs } from "../../jobs/operational-logs.js";
import type { LiveTvService } from "./service.js";

/**
 * Due-time-driven Live TV M3U/XMLTV refresh sweep (ADR-05 compliant):
 * Checks at most once every 15 minutes and performs zero writes when no
 * playlists have reached their `next_fetch_at` timestamp.
 */
const DUE_SWEEP_INTERVAL_MS = 15 * 60 * 1000;

export function startLiveTvRefreshSweep(
  liveTv: LiveTvService,
  logs?: OperationalLogs,
): () => void {
  const run = () => {
    void liveTv.syncDuePlaylists(10).catch(() => {
      void logs?.record("error", "live-tv", "playlist.sweep.failed");
    });
  };

  const bootTimer = setTimeout(run, 15_000);
  bootTimer.unref();
  const timer = setInterval(run, DUE_SWEEP_INTERVAL_MS);
  timer.unref();
  return () => {
    clearTimeout(bootTimer);
    clearInterval(timer);
  };
}
