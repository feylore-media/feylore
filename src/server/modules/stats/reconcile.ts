import { and, eq, isNull } from "drizzle-orm";
import type { Database } from "../../db/client.js";
import * as schema from "../../db/schema.js";
import { generateId } from "../../security/crypto.js";

export interface StatsReconcileCounts {
  users: number;
  completions: number;
  normalizedRatings: number;
}

/**
 * Canonical statistics & consumption integrity reconciliation.
 *
 * Ensures legacy completed `representation_progress` records that lack a
 * canonical `consumption_occurrences` row are represented cleanly and
 * normalizes any straggler `show` rating rows to `tv_show`.
 *
 * Idempotent: running multiple times produces zero duplicate rows.
 */
export async function reconcileCanonicalStats(
  db: Database,
  onlyUserId: string | null = null,
  signal?: AbortSignal,
): Promise<StatsReconcileCounts> {
  const counts: StatsReconcileCounts = {
    users: 0,
    completions: 0,
    normalizedRatings: 0,
  };

  const userRows = onlyUserId
    ? await db
        .select({ id: schema.users.id })
        .from(schema.users)
        .where(eq(schema.users.id, onlyUserId))
    : await db
        .select({ id: schema.users.id })
        .from(schema.users)
        .where(isNull(schema.users.disabledAt));

  for (const user of userRows) {
    signal?.throwIfAborted();
    counts.users += 1;

    const [progressRows, existingOccs] = await Promise.all([
      db
        .select()
        .from(schema.representationProgress)
        .where(eq(schema.representationProgress.userId, user.id)),
      db
        .select({
          workType: schema.consumptionOccurrences.workType,
          workId: schema.consumptionOccurrences.workId,
        })
        .from(schema.consumptionOccurrences)
        .where(eq(schema.consumptionOccurrences.userId, user.id)),
    ]);

    const occSet = new Set(
      existingOccs.map((o) => `${o.workType}:${o.workId}`),
    );

    for (const row of progressRows) {
      signal?.throwIfAborted();
      const key = `${row.workType}:${row.workId}`;
      if (occSet.has(key)) continue;

      const prov = row.nativeProvenanceJson as {
        rawValue?: Record<string, unknown>;
      } | null;
      const locator = (prov?.rawValue ?? row.locatorJson ?? {}) as Record<
        string,
        unknown
      >;
      const isDone =
        row.completedAt !== null ||
        locator.completed === true ||
        (typeof locator.positionSeconds === "number" &&
          typeof locator.durationSeconds === "number" &&
          locator.durationSeconds > 0 &&
          locator.positionSeconds / locator.durationSeconds >= 0.97);
      if (!isDone) continue;

      const completedAt = row.completedAt ?? row.updatedAt;
      await db.insert(schema.consumptionOccurrences).values({
        id: generateId(),
        userId: user.id,
        workType: row.workType,
        workId: row.workId,
        occurrenceNumber: 1,
        isRepeat: false,
        status: "completed",
        startedAt: row.startedAt ?? completedAt,
        completedAt,
        representationId: row.representationId ?? null,
        provenance: "imported",
        sourceType: "reconcile",
        sourceRecordId: row.id,
        workSnapshotJson: row.workSnapshotJson ?? null,
        createdAt: completedAt,
        updatedAt: completedAt,
      });
      occSet.add(key);
      counts.completions += 1;
    }

    // Normalize any legacy `show` rating rows to `tv_show`
    const legacyRatings = await db
      .select({
        subjectId: schema.userRatings.subjectId,
      })
      .from(schema.userRatings)
      .where(
        and(
          eq(schema.userRatings.userId, user.id),
          eq(schema.userRatings.subjectType, "show"),
        ),
      );
    for (const lr of legacyRatings) {
      const existingCanonical = await db.query.userRatings.findFirst({
        where: and(
          eq(schema.userRatings.userId, user.id),
          eq(schema.userRatings.subjectType, "tv_show"),
          eq(schema.userRatings.subjectId, lr.subjectId),
        ),
      });
      if (existingCanonical) {
        await db
          .delete(schema.userRatings)
          .where(
            and(
              eq(schema.userRatings.userId, user.id),
              eq(schema.userRatings.subjectType, "show"),
              eq(schema.userRatings.subjectId, lr.subjectId),
            ),
          );
      } else {
        await db
          .update(schema.userRatings)
          .set({ subjectType: "tv_show" })
          .where(
            and(
              eq(schema.userRatings.userId, user.id),
              eq(schema.userRatings.subjectType, "show"),
              eq(schema.userRatings.subjectId, lr.subjectId),
            ),
          );
      }
      counts.normalizedRatings += 1;
    }
  }

  return counts;
}
