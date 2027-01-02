import type { JobService } from "../service.js";
import type { Database } from "../../../db/client.js";
import { reconcileCanonicalStats } from "../../stats/reconcile.js";

export interface StatsBackfillPayload {
  userId?: string;
  feyloreJobId: string;
}

export async function runStatsBackfillJob(
  jobService: JobService,
  db: Database,
  payload: StatsBackfillPayload,
) {
  const { userId, feyloreJobId } = payload;
  const signal = jobService.registerCancellation(feyloreJobId);

  try {
    await jobService.updateStatus(feyloreJobId, "running");
    const counts = await reconcileCanonicalStats(db, userId ?? null, signal);
    await jobService.updateStatus(feyloreJobId, "completed", {
      logExcerpt: `Reconciled canonical stats for ${counts.users} user${
        counts.users === 1 ? "" : "s"
      } (${counts.completions} occurrences reconciled, ${counts.normalizedRatings} ratings normalized)`,
    });
  } catch (err) {
    if (jobService.isCancelled(signal)) {
      await jobService.updateStatus(feyloreJobId, "cancelled");
    } else {
      await jobService.updateStatus(feyloreJobId, "failed", {
        error: err instanceof Error ? err.message : "Unknown error",
      });
    }
  } finally {
    jobService.clearCancellation(feyloreJobId);
  }
}
