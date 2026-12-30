import type { ClubScheduleService } from "./schedules.js";
import type { ClubSelectionService } from "./selection.js";
import type { PlaybackPartyService } from "../playback/parties.js";
import type { OperationalLogs } from "../jobs/operational-logs.js";

const SCHEDULE_TICK_INTERVAL_MS = 60 * 60 * 1000;
const PARTY_SWEEP_INTERVAL_MS = 60 * 1000;

export function startClubScheduleSweep(
  clubSchedules: ClubScheduleService,
  selection: ClubSelectionService,
  logs?: OperationalLogs,
  playbackParties?: PlaybackPartyService,
): () => void {
  let selectionRunning = false;
  let partyRunning = false;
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

  const runPartySweep = () => {
    if (!playbackParties || partyRunning) return;
    partyRunning = true;
    void playbackParties
      .runWorkerSweep()
      .catch(() => {
        void logs?.record("error", "playback", "party.sweep.failed");
      })
      .finally(() => {
        partyRunning = false;
      });
  };

  run();
  runPartySweep();
  const timer = setInterval(run, SCHEDULE_TICK_INTERVAL_MS);
  const partyTimer = setInterval(runPartySweep, PARTY_SWEEP_INTERVAL_MS);
  return () => {
    clearInterval(timer);
    clearInterval(partyTimer);
  };
}
