import { and, desc, eq, inArray, sql } from "drizzle-orm";
import type { Database } from "../../db/client.js";
import * as s from "../../db/schema.js";
import type { ProgressLocator } from "../../../shared/progress-locator.js";

export interface WorkRef {
  workSubjectType: string;
  workSubjectId: string;
}

export interface BatchedWorkProgress {
  locator: ProgressLocator | null;
  percent: number | null;
  finished: boolean;
}

/**
 * Resolves canonical reading, listening, and viewing progress in batches
 * across `reading_progress`, `user_progress`, and `podcast_episode_user_state`
 * without issuing per-item queries.
 */
export async function batchViewerProgress(
  db: Database,
  userId: string,
  works: WorkRef[],
): Promise<Map<string, BatchedWorkProgress>> {
  const result = new Map<string, BatchedWorkProgress>();
  if (works.length === 0) return result;

  const unique = new Map<string, WorkRef>();
  for (const w of works) {
    if (!w.workSubjectType || !w.workSubjectId) continue;
    unique.set(`${w.workSubjectType}:${w.workSubjectId}`, w);
  }
  if (unique.size === 0) return result;

  const allIds = [...new Set([...unique.values()].map((w) => w.workSubjectId))];
  const podcastEpisodeIds = [
    ...new Set(
      [...unique.values()]
        .filter((w) => w.workSubjectType === "podcast_episode")
        .map((w) => w.workSubjectId),
    ),
  ];

  const [rpRows, podRows] = await Promise.all([
    db
      .select({
        workType: s.representationProgress.workType,
        workId: s.representationProgress.workId,
        locator: s.representationProgress.locatorJson,
        nativeProvenance: s.representationProgress.nativeProvenanceJson,
        completedAt: s.representationProgress.completedAt,
      })
      .from(s.representationProgress)
      .where(
        and(
          eq(s.representationProgress.userId, userId),
          inArray(s.representationProgress.workId, allIds),
        ),
      )
      .orderBy(
        desc(sql`${s.representationProgress.completedAt} IS NOT NULL`),
        desc(s.representationProgress.updatedAt),
        desc(s.representationProgress.id),
      ),
    podcastEpisodeIds.length > 0
      ? db
          .select({
            episodeId: s.podcastEpisodeUserState.episodeId,
            manualCompletedAt: s.podcastEpisodeUserState.manualCompletedAt,
          })
          .from(s.podcastEpisodeUserState)
          .where(
            and(
              eq(s.podcastEpisodeUserState.userId, userId),
              inArray(s.podcastEpisodeUserState.episodeId, podcastEpisodeIds),
            ),
          )
      : Promise.resolve([]),
  ]);

  // Canonical representation_progress across all media domains.
  for (const row of rpRows) {
    const key = `${row.workType}:${row.workId}`;
    if (!unique.has(key)) continue;
    const prov = row.nativeProvenance as { rawValue?: ProgressLocator } | null;
    const locator = (prov?.rawValue ?? row.locator) as ProgressLocator | null;
    const percent = row.completedAt ? 100 : extractPercentFromLocator(locator);
    result.set(key, {
      locator,
      percent,
      finished: Boolean(row.completedAt) || (percent !== null && percent >= 99),
    });
  }

  // Override with podcast_episode_user_state manual completion where available.
  for (const row of podRows) {
    if (!row.manualCompletedAt) continue;
    const key = `podcast_episode:${row.episodeId}`;
    if (!unique.has(key)) continue;
    const existing = result.get(key);
    result.set(key, {
      locator: existing?.locator ?? null,
      percent: 100,
      finished: true,
    });
  }

  return result;
}

export function extractPercentFromLocator(
  locator: ProgressLocator | Record<string, unknown> | null | undefined,
): number | null {
  if (!locator || typeof locator !== "object") return null;
  const rec = locator as Record<string, unknown>;
  if (typeof rec.totalProgression === "number") {
    return Math.min(100, Math.max(0, Math.round(rec.totalProgression * 100)));
  }
  if (typeof rec.progression === "number") {
    return Math.min(100, Math.max(0, Math.round(rec.progression * 100)));
  }
  if (
    typeof rec.positionSeconds === "number" &&
    typeof rec.durationSeconds === "number" &&
    rec.durationSeconds > 0
  ) {
    return Math.min(
      100,
      Math.max(
        0,
        Math.round((rec.positionSeconds / rec.durationSeconds) * 100),
      ),
    );
  }
  return null;
}
