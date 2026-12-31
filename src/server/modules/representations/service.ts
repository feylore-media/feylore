import { eq, and, asc, inArray, sql } from "drizzle-orm";
import path from "node:path";
import type { Database } from "../../db/client.js";
import * as schema from "../../db/schema.js";
import { generateId } from "../../security/crypto.js";
import {
  ForbiddenError,
  NotFoundError,
  ValidationError,
} from "../../../shared/errors.js";
import type { RepresentationFormat } from "../../../shared/subject.js";
import type { FileReferenceRegistry, FileService } from "../files/service.js";

export interface RepresentationImpactPreview {
  representationId: string;
  format: string;
  manifestationId: string | null;
  status: string;
  /** Strictly scoped to the requesting user — never leaks other users' private counts. */
  ownImpact: {
    hasReadingProgress: boolean;
    readingSessionsCount: number;
    bookmarksCount: number;
    annotationsCount: number;
    journalEntriesCount: number;
    downloadsCount: number;
  };
  /** Anonymized indicator shown only to storage-write admins when considering underlying file deletion. */
  otherUsersHaveActivity?: boolean;
  preservation: {
    parentWorkPreserved: true;
    parentEditionPreserved: true;
    otherActiveRepresentationsCount: number;
    ownPhysicalCopiesCount: number;
    historicalRecordsPreserved: true;
    locatorMigrationWarning: string;
  };
  files: Array<{
    fileId: string;
    displayName: string;
    size: number;
    mediaType: string | null;
    sharedElsewhere: boolean;
    storageReadOnly: boolean;
    canDeleteUnderlyingFile: boolean;
  }>;
  canDeleteUnderlyingFiles: boolean;
}

export interface RemoveRepresentationResult {
  representationId: string;
  status: "removed";
  removedAt: string;
  detachedFileIds: string[];
  deletedFileIds: string[];
  skippedFileDeletions: Array<{ fileId: string; reason: string }>;
  historicalRecordsPreserved: true;
}

export interface ReplaceRepresentationResult {
  previousRepresentationId: string;
  newRepresentationId: string;
  previousFormat: string;
  newFormat: string;
  sameFormat: boolean;
  locatorMigrationSkipped: true;
  locatorNotice: string;
  deletedPreviousFileIds: string[];
  skippedPreviousFileDeletions: Array<{ fileId: string; reason: string }>;
}

export class RepresentationService {
  constructor(private readonly db: Database) {}

  registerDetachHandler(registry: FileReferenceRegistry) {
    registry.register(async (fileId) => {
      await this.detachFile(fileId);
    });
  }

  async create(input: {
    format: RepresentationFormat | string;
    domainModule: string;
    manifestationId?: string | null;
  }) {
    const id = generateId();
    await this.db.insert(schema.representations).values({
      id,
      format: input.format,
      domainModule: input.domainModule,
      manifestationId: input.manifestationId ?? null,
      status: "active",
    });
    return id;
  }

  async get(id: string) {
    const row = await this.db.query.representations.findFirst({
      where: eq(schema.representations.id, id),
    });
    if (!row) throw new NotFoundError("Representation not found");
    return row;
  }

  async linkFile(
    representationId: string,
    fileId: string,
    role?: string,
    sortOrder = 0,
  ) {
    await this.get(representationId);
    await this.db
      .insert(schema.representationFiles)
      .values({ representationId, fileId, role, sortOrder })
      .onConflictDoNothing();
    await this.db
      .update(schema.representations)
      .set({
        unavailableAt: null,
        status: "active",
        removedAt: null,
        updatedAt: new Date(),
      })
      .where(eq(schema.representations.id, representationId));
  }

  async relinkContentFile(
    representationId: string,
    oldFileId: string,
    newFileId: string,
  ) {
    const replaced = await this.db
      .update(schema.representationFiles)
      .set({ fileId: newFileId })
      .where(
        and(
          eq(schema.representationFiles.representationId, representationId),
          eq(schema.representationFiles.fileId, oldFileId),
        ),
      )
      .returning({ id: schema.representationFiles.fileId });
    if (!replaced.length)
      throw new NotFoundError("Source representation link missing");
  }

  async unlinkFile(representationId: string, fileId: string) {
    await this.db
      .delete(schema.representationFiles)
      .where(
        and(
          eq(schema.representationFiles.representationId, representationId),
          eq(schema.representationFiles.fileId, fileId),
        ),
      );
    await this.refreshAvailability(representationId);
  }

  async detachFile(fileId: string) {
    const links = await this.db
      .select()
      .from(schema.representationFiles)
      .where(eq(schema.representationFiles.fileId, fileId));

    await this.db
      .delete(schema.representationFiles)
      .where(eq(schema.representationFiles.fileId, fileId));

    for (const link of links) {
      await this.refreshAvailability(link.representationId);
    }
  }

  async refreshAvailability(representationId: string) {
    const [{ count }] = await this.db
      .select({ count: sql<number>`count(*)::int` })
      .from(schema.representationFiles)
      .where(eq(schema.representationFiles.representationId, representationId));

    if (count === 0) {
      await this.db
        .update(schema.representations)
        .set({ unavailableAt: new Date(), updatedAt: new Date() })
        .where(eq(schema.representations.id, representationId));
    }
  }

  async listFilesForRepresentation(representationId: string) {
    return this.db
      .select({
        fileId: schema.representationFiles.fileId,
        role: schema.representationFiles.role,
        sortOrder: schema.representationFiles.sortOrder,
        linkedAt: schema.representationFiles.linkedAt,
      })
      .from(schema.representationFiles)
      .where(eq(schema.representationFiles.representationId, representationId))
      .orderBy(asc(schema.representationFiles.sortOrder));
  }

  async listFilesForRepresentations(representationIds: string[]) {
    if (representationIds.length === 0) return [];
    return this.db
      .select({
        representationId: schema.representationFiles.representationId,
        fileId: schema.representationFiles.fileId,
        role: schema.representationFiles.role,
        sortOrder: schema.representationFiles.sortOrder,
        linkedAt: schema.representationFiles.linkedAt,
      })
      .from(schema.representationFiles)
      .where(
        inArray(schema.representationFiles.representationId, representationIds),
      )
      .orderBy(asc(schema.representationFiles.sortOrder));
  }

  async findByFileId(fileId: string) {
    const links = await this.db
      .select({
        representation: schema.representations,
      })
      .from(schema.representationFiles)
      .innerJoin(
        schema.representations,
        eq(
          schema.representationFiles.representationId,
          schema.representations.id,
        ),
      )
      .where(
        and(
          eq(schema.representationFiles.fileId, fileId),
          eq(schema.representations.status, "active"),
        ),
      );
    return links.map((l) => l.representation);
  }

  private async isFileReferencedOutsideRepresentation(
    fileId: string,
    excludeRepresentationId: string,
  ): Promise<boolean> {
    const res = await this.db.$client.query(
      `SELECT (
        EXISTS(
          SELECT 1 FROM representation_files rf
          JOIN representations r ON r.id = rf.representation_id
          WHERE rf.file_id = $1 AND rf.representation_id <> $2 AND r.status = 'active'
        )
        OR EXISTS(SELECT 1 FROM books WHERE cover_file_id = $1)
        OR EXISTS(SELECT 1 FROM audiobooks WHERE cover_file_id = $1)
        OR EXISTS(SELECT 1 FROM movies WHERE cover_file_id = $1)
        OR EXISTS(SELECT 1 FROM tv_shows WHERE cover_file_id = $1)
        OR EXISTS(SELECT 1 FROM albums WHERE cover_file_id = $1)
        OR EXISTS(SELECT 1 FROM creative_work_manifestations WHERE cover_file_id = $1)
        OR EXISTS(SELECT 1 FROM people WHERE photo_file_id = $1)
        OR EXISTS(SELECT 1 FROM shelves WHERE artwork_file_id = $1)
        OR EXISTS(SELECT 1 FROM users WHERE avatar_file_id = $1)
        OR EXISTS(SELECT 1 FROM user_profiles WHERE banner_file_id = $1)
      ) AS referenced`,
      [fileId, excludeRepresentationId],
    );
    return Boolean(res.rows[0]?.referenced);
  }

  private async isStorageLocationReadOnly(
    storageLocationId: string,
  ): Promise<boolean> {
    const loc = await this.db.query.storageLocations.findFirst({
      where: eq(schema.storageLocations.id, storageLocationId),
      columns: { kind: true, operations: true },
    });
    if (!loc) return true;
    return loc.kind === "read_only" || !loc.operations?.delete;
  }

  /**
   * Privacy-safe impact preview for removing or replacing a representation.
   * Reusable across Books, Audiobooks, Movies, TV, Music, and TTRPG.
   * Never exposes other users' private counts or identities.
   */
  async previewRemovalImpact(params: {
    representationId: string;
    requestingUserId: string;
    workType: string;
    workId: string;
    canDeleteUnderlyingFiles: boolean;
  }): Promise<RepresentationImpactPreview> {
    const rep = await this.get(params.representationId);
    const fileLinks = await this.listFilesForRepresentation(rep.id);
    const fileIds = fileLinks.map((l) => l.fileId);

    const [
      ownProgressRow,
      ownSessionsCount,
      ownBookmarksCount,
      ownAnnotationsCount,
      ownJournalCount,
      ownDownloadsCount,
      siblingRepsCount,
      ownPhysicalCopiesCount,
    ] = await Promise.all([
      this.db.query.representationProgress.findFirst({
        where: and(
          eq(schema.representationProgress.userId, params.requestingUserId),
          eq(schema.representationProgress.representationId, rep.id),
        ),
        columns: { id: true },
      }),
      this.db
        .select({ count: sql<number>`count(*)::int` })
        .from(schema.consumptionSessions)
        .where(
          and(
            eq(schema.consumptionSessions.userId, params.requestingUserId),
            eq(schema.consumptionSessions.representationId, rep.id),
          ),
        )
        .then((r) => r[0]?.count ?? 0),
      this.db
        .select({ count: sql<number>`count(*)::int` })
        .from(schema.userBookmarks)
        .where(
          and(
            eq(schema.userBookmarks.userId, params.requestingUserId),
            eq(schema.userBookmarks.representationId, rep.id),
          ),
        )
        .then((r) => r[0]?.count ?? 0),
      this.db
        .select({ count: sql<number>`count(*)::int` })
        .from(schema.userAnnotations)
        .where(
          and(
            eq(schema.userAnnotations.userId, params.requestingUserId),
            eq(schema.userAnnotations.representationId, rep.id),
          ),
        )
        .then((r) => r[0]?.count ?? 0),
      this.db
        .select({ count: sql<number>`count(*)::int` })
        .from(schema.journalEntries)
        .where(
          and(
            eq(schema.journalEntries.userId, params.requestingUserId),
            eq(schema.journalEntries.representationId, rep.id),
          ),
        )
        .then((r) => r[0]?.count ?? 0),
      fileIds.length > 0
        ? this.db
            .select({ count: sql<number>`count(*)::int` })
            .from(schema.downloads)
            .where(
              and(
                eq(schema.downloads.userId, params.requestingUserId),
                inArray(schema.downloads.fileId, fileIds),
              ),
            )
            .then((r) => r[0]?.count ?? 0)
        : Promise.resolve(0),
      this.db.$client
        .query(
          `SELECT count(*)::int AS cnt FROM representations r
           JOIN creative_work_manifestations m ON m.id = r.manifestation_id
           JOIN creative_work_expressions e ON e.id = m.expression_id
           WHERE e.work_type = $1 AND e.work_id = $2
             AND r.id <> $3 AND r.status = 'active'`,
          [params.workType, params.workId, rep.id],
        )
        .then((r) => Number(r.rows[0]?.cnt ?? 0)),
      params.workType === "book"
        ? this.db.$client
            .query(
              `SELECT count(pc.id)::int AS cnt FROM physical_copies pc
               JOIN physical_holdings ph ON ph.id = pc.holding_id
               WHERE ph.user_id = $1 AND ph.work_type = 'book' AND ph.work_id = $2`,
              [params.requestingUserId, params.workId],
            )
            .then((r) => Number(r.rows[0]?.cnt ?? 0))
        : Promise.resolve(0),
    ]);

    let otherUsersHaveActivity: boolean | undefined;
    if (params.canDeleteUnderlyingFiles) {
      const other = await this.db.$client.query(
        `SELECT (
          EXISTS(SELECT 1 FROM representation_progress WHERE representation_id = $1 AND user_id <> $2)
          OR EXISTS(SELECT 1 FROM consumption_sessions WHERE representation_id = $1 AND user_id <> $2)
          OR EXISTS(SELECT 1 FROM user_bookmarks WHERE representation_id = $1 AND user_id <> $2)
          OR EXISTS(SELECT 1 FROM user_annotations WHERE representation_id = $1 AND user_id <> $2)
          OR EXISTS(SELECT 1 FROM journal_entries WHERE representation_id = $1 AND user_id <> $2)
        ) AS has_other`,
        [rep.id, params.requestingUserId],
      );
      otherUsersHaveActivity = Boolean(other.rows[0]?.has_other);
    }

    const fileRows =
      fileIds.length > 0
        ? await this.db
            .select()
            .from(schema.files)
            .where(inArray(schema.files.id, fileIds))
        : [];

    const files = await Promise.all(
      fileRows.map(async (f) => {
        const sharedElsewhere =
          await this.isFileReferencedOutsideRepresentation(f.id, rep.id);
        const storageReadOnly = await this.isStorageLocationReadOnly(
          f.storageLocationId,
        );
        const normalized = f.relativePath.replaceAll("\\", "/");
        return {
          fileId: f.id,
          displayName: path.posix.basename(normalized),
          size: f.size,
          mediaType: f.mediaType,
          sharedElsewhere,
          storageReadOnly,
          canDeleteUnderlyingFile:
            params.canDeleteUnderlyingFiles &&
            !sharedElsewhere &&
            !storageReadOnly,
        };
      }),
    );

    return {
      representationId: rep.id,
      format: rep.format,
      manifestationId: rep.manifestationId,
      status: rep.status,
      ownImpact: {
        hasReadingProgress: Boolean(ownProgressRow),
        readingSessionsCount: ownSessionsCount,
        bookmarksCount: ownBookmarksCount,
        annotationsCount: ownAnnotationsCount,
        journalEntriesCount: ownJournalCount,
        downloadsCount: ownDownloadsCount,
      },
      ...(otherUsersHaveActivity !== undefined
        ? { otherUsersHaveActivity }
        : {}),
      preservation: {
        parentWorkPreserved: true,
        parentEditionPreserved: true,
        otherActiveRepresentationsCount: siblingRepsCount,
        ownPhysicalCopiesCount,
        historicalRecordsPreserved: true,
        locatorMigrationWarning:
          "Existing reading progress, sessions, bookmarks, annotations, and journal entries remain preserved under this historical representation and are never silently migrated to another representation.",
      },
      files,
      canDeleteUnderlyingFiles:
        params.canDeleteUnderlyingFiles &&
        files.some((f) => f.canDeleteUnderlyingFile),
    };
  }

  /**
   * Safely removes a representation by retiring it (`status = 'removed'`) and detaching
   * its `representation_files` links while preserving historical identity and locator context
   * for reading_progress, sessions, bookmarks, annotations, occurrences, and journal entries.
   * Physical file deletion is a separate explicitly authorized step revalidated at execution time.
   */
  async removeRepresentation(params: {
    representationId: string;
    fileService: FileService;
    deleteUnderlyingFiles: boolean;
    canDeleteUnderlyingFiles: boolean;
    onFileDeleted?: (fileId: string) => Promise<void>;
  }): Promise<RemoveRepresentationResult> {
    if (params.deleteUnderlyingFiles && !params.canDeleteUnderlyingFiles) {
      throw new ForbiddenError(
        "Storage write permission is required to delete underlying files",
      );
    }

    const rep = await this.get(params.representationId);
    if (rep.status !== "active") {
      throw new ValidationError("Representation is already retired");
    }

    const fileLinks = await this.listFilesForRepresentation(rep.id);
    const fileIds = fileLinks.map((l) => l.fileId);
    const contentLink =
      fileLinks.find((l) => l.role === "content") ?? fileLinks[0];
    const primaryFile = contentLink
      ? await this.db.query.files.findFirst({
          where: eq(schema.files.id, contentLink.fileId),
        })
      : null;

    const now = new Date();
    const snapshot: schema.RepresentationHistoricalSnapshot = {
      format: rep.format,
      manifestationId: rep.manifestationId,
      displayName: primaryFile
        ? path.posix.basename(primaryFile.relativePath.replaceAll("\\", "/"))
        : null,
      mediaType: primaryFile?.mediaType ?? null,
      size: primaryFile?.size ?? null,
      checksum: primaryFile?.checksum ?? null,
      retiredAt: now.toISOString(),
      reason: "removed",
    };

    // Soft-retire representation row so all historical reading records keep representationId + locator context
    await this.db
      .delete(schema.representationFiles)
      .where(eq(schema.representationFiles.representationId, rep.id));

    await this.db
      .update(schema.representations)
      .set({
        status: "removed",
        removedAt: now,
        unavailableAt: now,
        historicalSnapshotJson: snapshot,
        updatedAt: now,
      })
      .where(eq(schema.representations.id, rep.id));

    const deletedFileIds: string[] = [];
    const skippedFileDeletions: Array<{ fileId: string; reason: string }> = [];

    if (params.deleteUnderlyingFiles && fileIds.length > 0) {
      for (const fileId of fileIds) {
        const shared = await this.isFileReferencedOutsideRepresentation(
          fileId,
          rep.id,
        );
        if (shared) {
          skippedFileDeletions.push({
            fileId,
            reason: "File is still referenced by another entity",
          });
          continue;
        }
        const fileRow = await this.db.query.files.findFirst({
          where: eq(schema.files.id, fileId),
        });
        if (!fileRow) continue;
        const readOnly = await this.isStorageLocationReadOnly(
          fileRow.storageLocationId,
        );
        if (readOnly) {
          skippedFileDeletions.push({
            fileId,
            reason: "Storage volume is read-only",
          });
          continue;
        }
        await params.fileService.deleteFile(fileId);
        if (params.onFileDeleted) {
          await params.onFileDeleted(fileId);
        }
        deletedFileIds.push(fileId);
      }
    }

    return {
      representationId: rep.id,
      status: "removed",
      removedAt: now.toISOString(),
      detachedFileIds: fileIds,
      deletedFileIds,
      skippedFileDeletions,
      historicalRecordsPreserved: true,
    };
  }

  /**
   * Safely replaces a representation by creating a NEW active representation linked to the
   * replacement file and retiring the old representation as `superseded` pointing to the new one.
   * Never silently migrates Readium Locators or Storyteller URI fragments — even for same-format
   * replacements, because internal spine/DOM structure may differ.
   */
  async replaceRepresentation(params: {
    representationId: string;
    newFileId: string;
    newFormat: string;
    fileService: FileService;
    deletePreviousFiles: boolean;
    canDeletePreviousFiles: boolean;
    onFileDeleted?: (fileId: string) => Promise<void>;
  }): Promise<ReplaceRepresentationResult> {
    if (params.deletePreviousFiles && !params.canDeletePreviousFiles) {
      throw new ForbiddenError(
        "Storage write permission is required to delete previous underlying files",
      );
    }

    const oldRep = await this.get(params.representationId);
    if (oldRep.status !== "active") {
      throw new ValidationError("Only active representations can be replaced");
    }

    const oldLinks = await this.listFilesForRepresentation(oldRep.id);
    const oldFileIds = oldLinks.map((l) => l.fileId);
    const oldContent =
      oldLinks.find((l) => l.role === "content") ?? oldLinks[0];
    const oldPrimaryFile = oldContent
      ? await this.db.query.files.findFirst({
          where: eq(schema.files.id, oldContent.fileId),
        })
      : null;

    // Verify new file exists
    await params.fileService.getFile(params.newFileId);

    const newRepId = await this.create({
      format: params.newFormat.toLowerCase(),
      domainModule: oldRep.domainModule,
      manifestationId: oldRep.manifestationId,
    });
    await this.linkFile(newRepId, params.newFileId, "content", 0);

    const now = new Date();
    const snapshot: schema.RepresentationHistoricalSnapshot = {
      format: oldRep.format,
      manifestationId: oldRep.manifestationId,
      displayName: oldPrimaryFile
        ? path.posix.basename(oldPrimaryFile.relativePath.replaceAll("\\", "/"))
        : null,
      mediaType: oldPrimaryFile?.mediaType ?? null,
      size: oldPrimaryFile?.size ?? null,
      checksum: oldPrimaryFile?.checksum ?? null,
      retiredAt: now.toISOString(),
      reason: "replaced",
    };

    // Detach old representation files and mark old representation superseded
    await this.db
      .delete(schema.representationFiles)
      .where(eq(schema.representationFiles.representationId, oldRep.id));

    await this.db
      .update(schema.representations)
      .set({
        status: "superseded",
        removedAt: now,
        unavailableAt: now,
        replacedByRepresentationId: newRepId,
        historicalSnapshotJson: snapshot,
        updatedAt: now,
      })
      .where(eq(schema.representations.id, oldRep.id));

    const deletedPreviousFileIds: string[] = [];
    const skippedPreviousFileDeletions: Array<{
      fileId: string;
      reason: string;
    }> = [];

    if (params.deletePreviousFiles && oldFileIds.length > 0) {
      for (const fileId of oldFileIds) {
        if (fileId === params.newFileId) continue;
        const shared = await this.isFileReferencedOutsideRepresentation(
          fileId,
          oldRep.id,
        );
        if (shared) {
          skippedPreviousFileDeletions.push({
            fileId,
            reason: "File is still referenced by another entity",
          });
          continue;
        }
        const fileRow = await this.db.query.files.findFirst({
          where: eq(schema.files.id, fileId),
        });
        if (!fileRow) continue;
        const readOnly = await this.isStorageLocationReadOnly(
          fileRow.storageLocationId,
        );
        if (readOnly) {
          skippedPreviousFileDeletions.push({
            fileId,
            reason: "Storage volume is read-only",
          });
          continue;
        }
        await params.fileService.deleteFile(fileId);
        if (params.onFileDeleted) {
          await params.onFileDeleted(fileId);
        }
        deletedPreviousFileIds.push(fileId);
      }
    }

    const sameFormat =
      oldRep.format.toLowerCase() === params.newFormat.toLowerCase();

    return {
      previousRepresentationId: oldRep.id,
      newRepresentationId: newRepId,
      previousFormat: oldRep.format,
      newFormat: params.newFormat.toLowerCase(),
      sameFormat,
      locatorMigrationSkipped: true,
      locatorNotice: sameFormat
        ? "Replacement created as a new representation. Previous reading progress, sessions, bookmarks, and annotations remain preserved under the superseded representation because internal locators may differ between editions or rebuilds."
        : `Format changed (${oldRep.format.toUpperCase()} → ${params.newFormat.toUpperCase()}). Previous reading progress, sessions, bookmarks, and annotations remain preserved under the superseded representation and were not migrated.`,
      deletedPreviousFileIds,
      skippedPreviousFileDeletions,
    };
  }

  toPublic(row: typeof schema.representations.$inferSelect) {
    return {
      id: row.id,
      manifestationId: row.manifestationId,
      format: row.format,
      domainModule: row.domainModule,
      status: row.status as "active" | "superseded" | "removed",
      unavailableAt: row.unavailableAt?.toISOString() ?? null,
      removedAt: row.removedAt?.toISOString() ?? null,
      replacedByRepresentationId: row.replacedByRepresentationId ?? null,
      historicalSnapshot: row.historicalSnapshotJson ?? null,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
    };
  }
}
