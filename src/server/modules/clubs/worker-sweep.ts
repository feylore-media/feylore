import type { ClubScheduleService } from "./schedules.js";
import type { ClubSelectionService } from "./selection.js";
import type { OperationalLogs } from "../jobs/operational-logs.js";

const SCHEDULE_TICK_INTERVAL_MS = 60 * 60 * 1000;

export function startClubScheduleSweep(
  clubSchedules: ClubScheduleService,
  selection: ClubSelectionService,
  logs?: OperationalLogs,
): () => void {
  let selectionRunning = false;
  const run = () => {
    void clubSchedules.runScheduleTick().catch(() => {
      void logs?.record("error", "clubs", "schedule.sweep.failed");
    });
    if (!selectionRunning) {
      selectionRunning = true;
      void selection
        .runTransitionSweep()
        .catch(() => {
          void logs?.record("error", "clubs", "selection.sweep.failed");
        })
        .finally(() => {
          selectionRunning = false;
        });
    }
  };

  run();
  const timer = setInterval(run, SCHEDULE_TICK_INTERVAL_MS);
  return () => clearInterval(timer);
}
