import { and, desc, eq } from "drizzle-orm";
import type { Database } from "../../db/client.js";
import * as schema from "../../db/schema.js";
import { generateId } from "../../security/crypto.js";
import { NotFoundError, ValidationError } from "../../../shared/errors.js";
import {
  normalizeUriFragment,
  type ReadingPositionAnchor,
} from "../../../shared/reading-position.js";
import {
  readingJournalEntryCreateSchema,
  readingJournalEntryUpdateSchema,
  type ReadingJournalEntryCreate,
  type ReadingJournalEntryPublic,
  type ReadingJournalEntryUpdate,
} from "../../../shared/reading-journal.js";

type WorkRef = { workType: string; workId: string };
type JournalSource = { type: string; recordId?: string | null };

function normalizedLocation(
  location: ReadingPositionAnchor | null | undefined,
): ReadingPositionAnchor | null {
  if (!location) return null;
  if (location.kind !== "resource" || !location.fragment) return location;
  return {
    ...location,
    fragment: normalizeUriFragment(location.fragment),
  };
}

function toPublic(
  row: typeof schema.journalEntries.$inferSelect,
): ReadingJournalEntryPublic {
  return {
    id: row.id,
    kind: row.kind as ReadingJournalEntryPublic["kind"],
    content: row.content,
    note: row.note,
    occurrenceId: row.occurrenceId,
    manifestationId: row.manifestationId,
    representationId: row.representationId,
    location: row.locationJson as ReadingJournalEntryPublic["location"],
    mappingQuality:
      row.mappingQuality as ReadingJournalEntryPublic["mappingQuality"],
    sourceType: row.sourceType,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

export class ReadingJournalService {
  constructor(private readonly db: Database) {}

  private async validateContext(
    userId: string,
    work: WorkRef,
    input: Pick<
      ReadingJournalEntryCreate,
      "occurrenceId" | "manifestationId" | "representationId"
    >,
  ) {
    if (input.occurrenceId) {
      const [occurrence] = await this.db
        .select({ id: schema.consumptionOccurrences.id })
        .from(schema.consumptionOccurrences)
        .innerJoin(
          schema.occurrenceWorkLinks,
          eq(
            schema.occurrenceWorkLinks.occurrenceId,
            schema.consumptionOccurrences.id,
          ),
        )
        .where(
          and(
            eq(schema.consumptionOccurrences.id, input.occurrenceId),
            eq(schema.consumptionOccurrences.userId, userId),
            eq(schema.occurrenceWorkLinks.workType, work.workType),
            eq(schema.occurrenceWorkLinks.workId, work.workId),
          ),
        )
        .limit(1);
      if (!occurrence)
        throw new ValidationError(
          "Reading occurrence does not belong to this work",
        );
    }

    if (input.manifestationId) {
      const [manifestation] = await this.db
        .select({ id: schema.creativeWorkManifestations.id })
        .from(schema.creativeWorkManifestations)
        .innerJoin(
          schema.creativeWorkExpressions,
          eq(
            schema.creativeWorkExpressions.id,
            schema.creativeWorkManifestations.expressionId,
          ),
        )
        .where(
          and(
            eq(schema.creativeWorkManifestations.id, input.manifestationId),
            eq(schema.creativeWorkExpressions.workType, work.workType),
            eq(schema.creativeWorkExpressions.workId, work.workId),
          ),
        )
        .limit(1);
      if (!manifestation)
        throw new ValidationError("Manifestation does not belong to this work");
    }

    if (input.representationId) {
      const [representation] = await this.db
        .select({
          id: schema.representations.id,
          manifestationId: schema.representations.manifestationId,
        })
        .from(schema.representations)
        .innerJoin(
          schema.creativeWorkManifestations,
          eq(
            schema.creativeWorkManifestations.id,
            schema.representations.manifestationId,
          ),
        )
        .innerJoin(
          schema.creativeWorkExpressions,
          eq(
            schema.creativeWorkExpressions.id,
            schema.creativeWorkManifestations.expressionId,
          ),
        )
        .where(
          and(
            eq(schema.representations.id, input.representationId),
            eq(schema.creativeWorkExpressions.workType, work.workType),
            eq(schema.creativeWorkExpressions.workId, work.workId),
          ),
        )
        .limit(1);
      if (!representation)
        throw new ValidationError(
          "Representation does not belong to this work",
        );
      if (
        input.manifestationId &&
        representation.manifestationId &&
        representation.manifestationId !== input.manifestationId
      )
        throw new ValidationError(
          "Representation does not belong to this manifestation",
        );
    }
  }

  async list(
    userId: string,
    work: WorkRef,
  ): Promise<ReadingJournalEntryPublic[]> {
    const rows = await this.db
      .select()
      .from(schema.journalEntries)
      .where(
        and(
          eq(schema.journalEntries.userId, userId),
          eq(schema.journalEntries.subjectType, work.workType),
          eq(schema.journalEntries.subjectId, work.workId),
        ),
      )
      .orderBy(desc(schema.journalEntries.createdAt))
      .limit(500);
    return rows.map(toPublic);
  }

  async create(
    userId: string,
    work: WorkRef,
    rawInput: ReadingJournalEntryCreate,
    source: JournalSource = { type: "feylore" },
  ): Promise<ReadingJournalEntryPublic> {
    const input = readingJournalEntryCreateSchema.parse(rawInput);
    await this.validateContext(userId, work, input);
    if (source.recordId) {
      const [existing] = await this.db
        .select()
        .from(schema.journalEntries)
        .where(
          and(
            eq(schema.journalEntries.userId, userId),
            eq(schema.journalEntries.sourceType, source.type),
            eq(schema.journalEntries.sourceRecordId, source.recordId),
          ),
        )
        .limit(1);
      if (existing) {
        if (
          existing.subjectType !== work.workType ||
          existing.subjectId !== work.workId
        )
          throw new ValidationError(
            "Source record is already associated with another work",
          );
        return toPublic(existing);
      }
    }
    const [row] = await this.db
      .insert(schema.journalEntries)
      .values({
        id: generateId(),
        userId,
        subjectType: work.workType,
        subjectId: work.workId,
        kind: input.kind,
        content: input.content,
        note: input.note ?? null,
        occurrenceId: input.occurrenceId ?? null,
        manifestationId: input.manifestationId ?? null,
        representationId: input.representationId ?? null,
        locationJson: normalizedLocation(input.location),
        mappingQuality: input.mappingQuality,
        sourceType: source.type,
        sourceRecordId: source.recordId ?? null,
      })
      .returning();
    if (!row) throw new Error("Journal entry could not be created");
    return toPublic(row);
  }

  async update(
    userId: string,
    work: WorkRef,
    entryId: string,
    rawInput: ReadingJournalEntryUpdate,
  ): Promise<ReadingJournalEntryPublic> {
    const input = readingJournalEntryUpdateSchema.parse(rawInput);
    await this.validateContext(userId, work, input);
    const [existing] = await this.db
      .select()
      .from(schema.journalEntries)
      .where(
        and(
          eq(schema.journalEntries.id, entryId),
          eq(schema.journalEntries.userId, userId),
          eq(schema.journalEntries.subjectType, work.workType),
          eq(schema.journalEntries.subjectId, work.workId),
        ),
      )
      .limit(1);
    if (!existing) throw new NotFoundError("Journal entry not found");
    const [updated] = await this.db
      .update(schema.journalEntries)
      .set({
        ...(input.kind === undefined ? {} : { kind: input.kind }),
        ...(input.content === undefined ? {} : { content: input.content }),
        ...(input.note === undefined ? {} : { note: input.note }),
        ...(input.occurrenceId === undefined
          ? {}
          : { occurrenceId: input.occurrenceId }),
        ...(input.manifestationId === undefined
          ? {}
          : { manifestationId: input.manifestationId }),
        ...(input.representationId === undefined
          ? {}
          : { representationId: input.representationId }),
        ...(input.location === undefined
          ? {}
          : { locationJson: normalizedLocation(input.location) }),
        ...(input.mappingQuality === undefined
          ? {}
          : { mappingQuality: input.mappingQuality }),
        updatedAt: new Date(),
      })
      .where(eq(schema.journalEntries.id, existing.id))
      .returning();
    if (!updated) throw new Error("Journal entry could not be updated");
    return toPublic(updated);
  }

  async delete(userId: string, work: WorkRef, entryId: string): Promise<void> {
    const [deleted] = await this.db
      .delete(schema.journalEntries)
      .where(
        and(
          eq(schema.journalEntries.id, entryId),
          eq(schema.journalEntries.userId, userId),
          eq(schema.journalEntries.subjectType, work.workType),
          eq(schema.journalEntries.subjectId, work.workId),
        ),
      )
      .returning({ id: schema.journalEntries.id });
    if (!deleted) throw new NotFoundError("Journal entry not found");
  }
}
