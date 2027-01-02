import { and, eq, inArray } from "drizzle-orm";
import type { Database } from "../../db/client.js";
import * as schema from "../../db/schema.js";
import { parseReleaseDate } from "../../../shared/calendar.js";

export type ProjectableWorkType =
  "book" | "audiobook" | "comic" | "album" | "movie" | "show" | "tv_episode";

function providerPriority(subjectType: string, providerKey: string): number {
  const order =
    subjectType === "audiobook"
      ? ["audible", "embedded.audio.tags"]
      : ["hardcover", "open-library", "embedded.epub.opf"];
  const idx = order.indexOf(providerKey);
  return idx < 0 ? -1 : idx;
}

/**
 * Maintains the rebuildable, indexed `work_release_dates` projection table
 * from authoritative domain tables, `metadata_records`, and `field_overrides`.
 */
export class WorkReleaseProjectionService {
  constructor(private readonly db: Database) {}

  async upsertWorkRelease(input: {
    workType: ProjectableWorkType;
    workId: string;
    manifestationId?: string | null;
    releaseType?: string;
    region?: string;
    rawDate: unknown;
    status?: string;
    providerKey?: string;
    isOverride?: boolean;
  }): Promise<void> {
    const releaseType = input.releaseType ?? "primary";
    const region = input.region ?? "";
    const parsed = parseReleaseDate(input.rawDate);

    if (parsed.precision === "unknown") {
      await this.db
        .delete(schema.workReleaseDates)
        .where(
          and(
            eq(schema.workReleaseDates.workType, input.workType),
            eq(schema.workReleaseDates.workId, input.workId),
            eq(schema.workReleaseDates.releaseType, releaseType),
            eq(schema.workReleaseDates.region, region),
          ),
        );
      return;
    }

    const status =
      input.status ?? (parsed.precision === "day" ? "confirmed" : "tentative");

    const existing = await this.db.query.workReleaseDates.findFirst({
      where: and(
        eq(schema.workReleaseDates.workType, input.workType),
        eq(schema.workReleaseDates.workId, input.workId),
        eq(schema.workReleaseDates.releaseType, releaseType),
        eq(schema.workReleaseDates.region, region),
      ),
    });

    const previousReleaseDate =
      existing &&
      existing.releaseDate &&
      parsed.day &&
      existing.releaseDate !== parsed.day
        ? existing.releaseDate
        : (existing?.previousReleaseDate ?? null);
    const previousReleaseBucket =
      existing &&
      existing.releaseBucket &&
      parsed.bucket &&
      existing.releaseBucket !== parsed.bucket
        ? existing.releaseBucket
        : (existing?.previousReleaseBucket ?? null);

    await this.db
      .insert(schema.workReleaseDates)
      .values({
        workType: input.workType,
        workId: input.workId,
        manifestationId: input.manifestationId ?? null,
        releaseType,
        region,
        datePrecision: parsed.precision,
        releaseDate: parsed.day,
        releaseBucket: parsed.bucket,
        releaseWindowLabel: parsed.label,
        status,
        previousReleaseDate,
        previousReleaseBucket,
        providerKey: input.providerKey ?? "canonical",
        isOverride: input.isOverride ?? false,
        updatedAt: new Date(),
      })
      .onConflictDoUpdate({
        target: [
          schema.workReleaseDates.workType,
          schema.workReleaseDates.workId,
          schema.workReleaseDates.releaseType,
          schema.workReleaseDates.region,
        ],
        set: {
          manifestationId: input.manifestationId ?? null,
          datePrecision: parsed.precision,
          releaseDate: parsed.day,
          releaseBucket: parsed.bucket,
          releaseWindowLabel: parsed.label,
          status,
          previousReleaseDate,
          previousReleaseBucket,
          providerKey: input.providerKey ?? "canonical",
          isOverride: input.isOverride ?? false,
          updatedAt: new Date(),
        },
      });
  }

  async deleteWork(workType: string, workId: string): Promise<void> {
    await this.db
      .delete(schema.workReleaseDates)
      .where(
        and(
          eq(schema.workReleaseDates.workType, workType),
          eq(schema.workReleaseDates.workId, workId),
        ),
      );
  }

  /**
   * Re-sync `work_release_dates` for a `book` or `audiobook` from
   * `metadata_records` + `field_overrides` (override takes precedence).
   */
  async syncBookOrAudiobook(
    workType: "book" | "audiobook",
    workId: string,
  ): Promise<void> {
    const field = workType === "audiobook" ? "releaseDate" : "publicationDate";
    const [override] = await this.db
      .select()
      .from(schema.fieldOverrides)
      .where(
        and(
          eq(schema.fieldOverrides.subjectType, workType),
          eq(schema.fieldOverrides.subjectId, workId),
          inArray(schema.fieldOverrides.field, [
            "publicationDate",
            "releaseDate",
          ]),
        ),
      )
      .limit(1);

    if (override) {
      await this.upsertWorkRelease({
        workType,
        workId,
        rawDate: override.value,
        providerKey: "override",
        isOverride: true,
      });
      return;
    }

    const records = await this.db
      .select({
        providerKey: schema.metadataRecords.providerKey,
        payload: schema.metadataRecords.payload,
      })
      .from(schema.metadataRecords)
      .where(
        and(
          eq(schema.metadataRecords.subjectType, workType),
          eq(schema.metadataRecords.subjectId, workId),
        ),
      );

    let bestPriority = -1;
    let chosen: { providerKey: string; rawDate: unknown } | null = null;
    for (const r of records) {
      const p = providerPriority(workType, r.providerKey);
      if (p < 0) continue;
      if (bestPriority < 0 || p < bestPriority) {
        bestPriority = p;
        chosen = {
          providerKey: r.providerKey,
          rawDate: r.payload?.[field],
        };
      }
    }

    await this.upsertWorkRelease({
      workType,
      workId,
      rawDate: chosen?.rawDate ?? null,
      providerKey: chosen?.providerKey ?? "canonical",
      isOverride: false,
    });
  }
}
