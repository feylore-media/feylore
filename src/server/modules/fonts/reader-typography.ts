/**
 * Reader typography preferences service.
 *
 * Manages per-user global reader typography and per-work reader preference
 * overrides with optimistic concurrency (revision conflict → 409).
 */

import { eq, and } from "drizzle-orm";
import type { Database } from "../../db/client.js";
import * as schema from "../../db/schema.js";
import {
  readerTypographyPreferencesV1Schema,
  DEFAULT_READER_TYPOGRAPHY_V1,
  workReaderPreferencesV1Schema,
  DEFAULT_WORK_READER_PREFERENCES_V1,
  type ReaderTypographyResponse,
  type ReaderTypographyUpdate,
  type WorkReaderPreferencesResponse,
  type WorkReaderPreferencesUpdate,
} from "../../../shared/fonts.js";
import { ConflictError } from "../../../shared/errors.js";

export class ReaderTypographyService {
  constructor(private readonly db: Database) {}

  // -------------------------------------------------------------------------
  // Global reader typography
  // -------------------------------------------------------------------------

  async getTypography(userId: string): Promise<ReaderTypographyResponse> {
    const row = await this.db.query.userReaderPreferences.findFirst({
      where: eq(schema.userReaderPreferences.userId, userId),
    });

    if (!row) {
      return {
        typography: { ...DEFAULT_READER_TYPOGRAPHY_V1 },
        revision: 0,
        updatedAt: new Date().toISOString(),
      };
    }

    const parsed = readerTypographyPreferencesV1Schema.safeParse(
      row.typography,
    );
    return {
      typography: parsed.success
        ? parsed.data
        : { ...DEFAULT_READER_TYPOGRAPHY_V1 },
      revision: row.revision,
      updatedAt: row.updatedAt.toISOString(),
    };
  }

  async putTypography(
    userId: string,
    update: ReaderTypographyUpdate,
  ): Promise<ReaderTypographyResponse> {
    const validated = readerTypographyPreferencesV1Schema.parse(
      update.typography,
    );

    const existing = await this.db.query.userReaderPreferences.findFirst({
      where: eq(schema.userReaderPreferences.userId, userId),
    });

    if (!existing) {
      // First write — expectedRevision should be absent or 0.
      if (update.expectedRevision && update.expectedRevision !== 0) {
        throw new ConflictError(
          "Revision conflict: no existing preferences found",
        );
      }
      await this.db.insert(schema.userReaderPreferences).values({
        userId,
        typography: validated as unknown as Record<string, unknown>,
        revision: 1,
        updatedAt: new Date(),
      });
      return {
        typography: validated,
        revision: 1,
        updatedAt: new Date().toISOString(),
      };
    }

    // Optimistic concurrency check.
    if (
      update.expectedRevision !== undefined &&
      update.expectedRevision !== existing.revision
    ) {
      throw new ConflictError(
        `Revision conflict: expected ${update.expectedRevision}, current is ${existing.revision}`,
      );
    }

    const nextRevision = existing.revision + 1;
    await this.db
      .update(schema.userReaderPreferences)
      .set({
        typography: validated as unknown as Record<string, unknown>,
        revision: nextRevision,
        updatedAt: new Date(),
      })
      .where(eq(schema.userReaderPreferences.userId, userId));

    return {
      typography: validated,
      revision: nextRevision,
      updatedAt: new Date().toISOString(),
    };
  }

  // -------------------------------------------------------------------------
  // Per-work reader preferences
  // -------------------------------------------------------------------------

  async getWorkPreferences(
    userId: string,
    workType: string,
    workId: string,
  ): Promise<WorkReaderPreferencesResponse> {
    const row = await this.db.query.userWorkReaderPreferences.findFirst({
      where: and(
        eq(schema.userWorkReaderPreferences.userId, userId),
        eq(schema.userWorkReaderPreferences.workType, workType),
        eq(schema.userWorkReaderPreferences.workId, workId),
      ),
    });

    if (!row) {
      return {
        preferences: null,
        revision: null,
        updatedAt: null,
      };
    }

    const parsed = workReaderPreferencesV1Schema.safeParse(row.preferences);
    return {
      preferences: parsed.success
        ? parsed.data
        : { ...DEFAULT_WORK_READER_PREFERENCES_V1 },
      revision: row.revision,
      updatedAt: row.updatedAt.toISOString(),
    };
  }

  async putWorkPreferences(
    userId: string,
    workType: string,
    workId: string,
    update: WorkReaderPreferencesUpdate,
  ): Promise<WorkReaderPreferencesResponse> {
    const validated = workReaderPreferencesV1Schema.parse(update.preferences);

    const existing = await this.db.query.userWorkReaderPreferences.findFirst({
      where: and(
        eq(schema.userWorkReaderPreferences.userId, userId),
        eq(schema.userWorkReaderPreferences.workType, workType),
        eq(schema.userWorkReaderPreferences.workId, workId),
      ),
    });

    if (!existing) {
      if (update.expectedRevision && update.expectedRevision !== 0) {
        throw new ConflictError(
          "Revision conflict: no existing work preferences found",
        );
      }
      const id = (await import("../../security/crypto.js")).generateId();
      await this.db.insert(schema.userWorkReaderPreferences).values({
        id,
        userId,
        workType,
        workId,
        preferences: validated as unknown as Record<string, unknown>,
        revision: 1,
        updatedAt: new Date(),
      });
      return {
        preferences: validated,
        revision: 1,
        updatedAt: new Date().toISOString(),
      };
    }

    if (
      update.expectedRevision !== undefined &&
      update.expectedRevision !== existing.revision
    ) {
      throw new ConflictError(
        `Revision conflict: expected ${update.expectedRevision}, current is ${existing.revision}`,
      );
    }

    const nextRevision = existing.revision + 1;
    await this.db
      .update(schema.userWorkReaderPreferences)
      .set({
        preferences: validated as unknown as Record<string, unknown>,
        revision: nextRevision,
        updatedAt: new Date(),
      })
      .where(eq(schema.userWorkReaderPreferences.id, existing.id));

    return {
      preferences: validated,
      revision: nextRevision,
      updatedAt: new Date().toISOString(),
    };
  }

  async deleteWorkPreferences(
    userId: string,
    workType: string,
    workId: string,
  ): Promise<void> {
    const existing = await this.db.query.userWorkReaderPreferences.findFirst({
      where: and(
        eq(schema.userWorkReaderPreferences.userId, userId),
        eq(schema.userWorkReaderPreferences.workType, workType),
        eq(schema.userWorkReaderPreferences.workId, workId),
      ),
    });
    if (!existing) return;
    await this.db
      .delete(schema.userWorkReaderPreferences)
      .where(eq(schema.userWorkReaderPreferences.id, existing.id));
  }
}
