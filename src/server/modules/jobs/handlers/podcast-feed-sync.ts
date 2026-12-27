import type { JobService } from "../service.js";
import type { PodcastsService } from "../../podcasts/service.js";
export interface PodcastFeedSyncPayload {
  feedId: string;
  scheduled?: boolean;
  feyloreJobId: string;
}

export async function runPodcastFeedSyncJob(
  jobService: JobService,
  subscriptions: PodcastsService,
  payload: PodcastFeedSyncPayload,
) {
  const { feedId, feyloreJobId } = payload;
  const signal = jobService.registerCancellation(feyloreJobId);

  try {
    await jobService.updateStatus(feyloreJobId, "running");
    if (jobService.isCancelled(signal)) {
      await jobService.updateStatus(feyloreJobId, "cancelled");
      return;
    }
    await subscriptions.syncSource(feedId, payload.scheduled);
    await jobService.updateStatus(feyloreJobId, "completed", {
      logExcerpt: `Synced publication feed ${feedId}`,
    });
  } catch {
    if (jobService.isCancelled(signal)) {
      await jobService.updateStatus(feyloreJobId, "cancelled");
    } else {
      await jobService.updateStatus(feyloreJobId, "failed", {
        error: "Publication feed refresh failed",
      });
    }
  } finally {
    jobService.clearCancellation(feyloreJobId);
  }
}
