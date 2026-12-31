import { inArray } from "drizzle-orm";
import type { Database } from "../../db/client.js";
import * as s from "../../db/schema.js";
import type { UserStateService } from "../user-state/service.js";
import type { ReadingProgressService } from "../reading-progress/service.js";
import type { ProgressLocator } from "../../../shared/progress-locator.js";
import type { ConsumptionTarget } from "../../../shared/clubs.js";
import { canSeeClubLocation, safeLocationLabel } from "./safe-projection.js";
import { batchViewerProgress } from "./consumption-progress.js";

export class ClubContentProjection {
  constructor(
    private db: Database,
    private state: UserStateService,
    private primary?: ReadingProgressService,
  ) {}

  async progress(
    userId: string,
    read: typeof s.clubReads.$inferSelect,
  ): Promise<ProgressLocator | null> {
    if (!read.workSubjectId) return null;
    if (this.primary) {
      const primary = await this.primary.getPrimaryProgressForWork(
        userId,
        read.workSubjectType,
        read.workSubjectId,
      );
      if (primary) return { kind: "reading", ...primary.progress.locator };
    }
    const batched = await batchViewerProgress(this.db, userId, [
      {
        workSubjectType: read.workSubjectType,
        workSubjectId: read.workSubjectId,
      },
    ]);
    return (
      batched.get(`${read.workSubjectType}:${read.workSubjectId}`)?.locator ??
      (
        await this.state.getProgress(
          userId,
          read.workSubjectType,
          read.workSubjectId,
        )
      )?.locator ??
      null
    );
  }

  async topics(userId: string, topics: (typeof s.clubTopics.$inferSelect)[]) {
    const ids = [
      ...new Set(
        topics.map((t) => t.clubReadId).filter((id): id is string => !!id),
      ),
    ];
    const occurrenceIds = topics
      .map((t) => t.scheduleOccurrenceId)
      .filter((id): id is string => !!id);
    const [reads, occurrences] = await Promise.all([
      ids.length
        ? this.db.select().from(s.clubReads).where(inArray(s.clubReads.id, ids))
        : [],
      occurrenceIds.length
        ? this.db
            .select()
            .from(s.clubScheduleOccurrences)
            .where(inArray(s.clubScheduleOccurrences.id, occurrenceIds))
        : [],
    ]);

    const workRefs = [
      ...reads
        .filter((r) => Boolean(r.workSubjectId))
        .map((r) => ({
          workSubjectType: r.workSubjectType,
          workSubjectId: r.workSubjectId!,
        })),
      ...topics
        .filter((t) => !t.clubReadId && Boolean(t.workSubjectId))
        .map((t) => ({
          workSubjectType: t.workSubjectType ?? "book",
          workSubjectId: t.workSubjectId!,
        })),
    ];
    const batched = await batchViewerProgress(this.db, userId, workRefs);
    const readMap = new Map(reads.map((r) => [r.id, r]));
    const occMap = new Map(occurrences.map((o) => [o.id, o]));

    return new Map(
      topics.map((topic) => {
        const occurrence = topic.scheduleOccurrenceId
          ? occMap.get(topic.scheduleOccurrenceId)
          : undefined;
        const consumption = occurrence?.consumption as
          ConsumptionTarget | undefined;
        const read = topic.clubReadId
          ? readMap.get(topic.clubReadId)
          : undefined;
        const locator = read?.workSubjectId
          ? (batched.get(`${read.workSubjectType}:${read.workSubjectId}`)
              ?.locator ?? null)
          : !topic.clubReadId && topic.workSubjectId
            ? (batched.get(
                `${topic.workSubjectType ?? "book"}:${topic.workSubjectId}`,
              )?.locator ?? null)
            : null;
        const visible =
          (!occurrence || occurrence.opensAt.getTime() <= Date.now()) &&
          ((!topic.clubReadId && !consumption) ||
            canSeeClubLocation(locator, topic.spoilerBoundary, consumption));
        return [
          topic.id,
          {
            visible,
            label: safeLocationLabel(topic.mediaLocation, consumption),
            progress: locator,
            consumption: consumption
              ? consumption.kind === "custom"
                ? { kind: "custom" as const, label: "Unordered location" }
                : { ...consumption, label: undefined }
              : null,
          },
        ];
      }),
    );
  }

  async quotes(userId: string, quotes: (typeof s.clubQuotes.$inferSelect)[]) {
    const ids = [
      ...new Set(
        quotes.map((q) => q.clubReadId).filter((id): id is string => !!id),
      ),
    ];
    const reads = ids.length
      ? await this.db
          .select()
          .from(s.clubReads)
          .where(inArray(s.clubReads.id, ids))
      : [];

    const workRefs = [
      ...reads
        .filter((r) => Boolean(r.workSubjectId))
        .map((r) => ({
          workSubjectType: r.workSubjectType,
          workSubjectId: r.workSubjectId!,
        })),
      ...quotes
        .filter((q) => !q.clubReadId && Boolean(q.workSubjectId))
        .map((q) => ({
          workSubjectType: q.workSubjectType,
          workSubjectId: q.workSubjectId,
        })),
    ];
    const batched = await batchViewerProgress(this.db, userId, workRefs);
    const readMap = new Map(reads.map((r) => [r.id, r]));

    return new Map(
      quotes.map((quote) => {
        const read = quote.clubReadId
          ? readMap.get(quote.clubReadId)
          : undefined;
        const locator = quote.locatorJson as {
          totalProgression?: number;
        } | null;
        const boundary =
          quote.spoilerBoundary ??
          (locator?.totalProgression !== undefined
            ? {
                kind: "chapter" as const,
                progression: locator.totalProgression,
              }
            : { kind: "final" as const });
        const viewerLocator = read?.workSubjectId
          ? (batched.get(`${read.workSubjectType}:${read.workSubjectId}`)
              ?.locator ?? null)
          : !quote.clubReadId
            ? (batched.get(`${quote.workSubjectType}:${quote.workSubjectId}`)
                ?.locator ?? null)
            : null;
        return [
          quote.id,
          {
            visible: canSeeClubLocation(viewerLocator, boundary),
            label: safeLocationLabel(quote.mediaLocation ?? boundary),
            boundary,
          },
        ];
      }),
    );
  }

  async quote(userId: string, quote: typeof s.clubQuotes.$inferSelect) {
    return (await this.quotes(userId, [quote])).get(quote.id)!;
  }
}
