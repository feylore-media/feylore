import path from "node:path";
import type { Database } from "../../db/client.js";
import type { FileService } from "../files/service.js";
import { NotFoundError, StorageReadOnlyError } from "../../../shared/errors.js";
import { renderDestinationTemplate } from "../../../shared/media-processing.js";
import { normalizeRelativePath } from "../../security/paths.js";
import { hashFileOnce, placeManagedFile } from "../intake/storage-placement.js";

export interface OrganizeRepresentationResult {
  representationId: string;
  fileId: string;
  previousPath: string;
  destinationPath: string;
  destinationStorageId: string;
  moved: boolean;
  dryRun: boolean;
}

/**
 * Independent managed file organization & relocation service.
 * Operates on any already-registered representation; never modifies read-only storage.
 */
export class MediaOrganizationService {
  constructor(
    private readonly db: Database,
    private readonly files: FileService,
  ) {}

  async organizeRepresentation(input: {
    representationId: string;
    template?: string;
    destinationStorageId?: string;
    dryRun?: boolean;
    signal?: AbortSignal;
  }): Promise<OrganizeRepresentationResult> {
    const row = (
      await this.db.$client.query<{
        rep_id: string;
        domain_module: string;
        format: string;
        work_type: string | null;
        work_id: string | null;
        file_id: string;
        storage_location_id: string;
        relative_path: string;
        size: number;
        checksum: string | null;
      }>(
        `SELECT r.id rep_id, r.domain_module, r.format, e.work_type, e.work_id,
                f.id file_id, f.storage_location_id, f.relative_path, f.size, f.checksum
         FROM representations r
         LEFT JOIN creative_work_manifestations m ON m.id = r.manifestation_id
         LEFT JOIN creative_work_expressions e ON e.id = m.expression_id
         JOIN representation_files rf ON rf.representation_id = r.id
         JOIN files f ON f.id = rf.file_id
         WHERE r.id = $1 AND r.status = 'active'
         ORDER BY rf.sort_order ASC
         LIMIT 1`,
        [input.representationId],
      )
    ).rows[0];

    if (!row) throw new NotFoundError("Representation not found");

    const storage = this.files.getStorageService();
    const sourceAdapter = storage.get(row.storage_location_id);
    const destStorageId =
      input.destinationStorageId ??
      (sourceAdapter.kind === "managed"
        ? row.storage_location_id
        : await this.files.getManagedStorageLocationId());
    if (!destStorageId) {
      throw new NotFoundError(
        "No writable managed storage location configured",
      );
    }
    const destAdapter = storage.get(destStorageId);
    if (destAdapter.kind !== "managed") {
      throw new StorageReadOnlyError(
        "Organization destination must be managed writable storage",
      );
    }

    const meta = await this.loadWorkTemplateValues(
      row.work_type,
      row.work_id,
      row.relative_path,
    );
    const defaultTemplate =
      row.domain_module === "music"
        ? "{artist}/{album}/{filename}"
        : row.domain_module === "movies"
          ? "{title} ({year})/{filename}"
          : row.domain_module === "tv"
            ? "{show}/Season {season}/{filename}"
            : "{author}/{title}/{title}.{ext}";

    const targetPath = normalizeRelativePath(
      renderDestinationTemplate(input.template ?? defaultTemplate, meta),
    );

    if (
      input.dryRun ||
      (destStorageId === row.storage_location_id &&
        targetPath === row.relative_path)
    ) {
      return {
        representationId: row.rep_id,
        fileId: row.file_id,
        previousPath: row.relative_path,
        destinationPath: targetPath,
        destinationStorageId: destStorageId,
        moved: false,
        dryRun: Boolean(input.dryRun),
      };
    }

    // Same managed storage: atomic move if move operation is allowed
    if (
      destStorageId === row.storage_location_id &&
      sourceAdapter.kind === "managed" &&
      sourceAdapter.operations.move
    ) {
      await sourceAdapter.move(row.relative_path, targetPath);
      await this.db.$client.query(
        `UPDATE files SET relative_path = $2, updated_at = now() WHERE id = $1`,
        [row.file_id, targetPath],
      );
      return {
        representationId: row.rep_id,
        fileId: row.file_id,
        previousPath: row.relative_path,
        destinationPath: targetPath,
        destinationStorageId: destStorageId,
        moved: true,
        dryRun: false,
      };
    }

    // Cross-mount or read-only source: copy into managed destination without modifying source
    const sourceFull = await sourceAdapter.resolve(row.relative_path);
    const hashed = row.checksum
      ? { size: Number(row.size), checksum: row.checksum }
      : await hashFileOnce(sourceFull, {
          hashEnabled: true,
          signal: input.signal,
        });
    const placed = await placeManagedFile({
      sourceFullPath: sourceFull,
      sourceSize: hashed.size,
      sourceChecksum: hashed.checksum,
      destAdapter,
      destStorageLocationId: destStorageId,
      targetRelativePath: targetPath,
      verifyManagedCopy: true,
      signal: input.signal,
    });
    await this.db.$client.query(
      `UPDATE files
       SET storage_location_id = $2, relative_path = $3, updated_at = now()
       WHERE id = $1`,
      [row.file_id, placed.storageLocationId, placed.relativePath],
    );
    return {
      representationId: row.rep_id,
      fileId: row.file_id,
      previousPath: row.relative_path,
      destinationPath: placed.relativePath,
      destinationStorageId: placed.storageLocationId,
      moved: true,
      dryRun: false,
    };
  }

  private async loadWorkTemplateValues(
    workType: string | null,
    workId: string | null,
    relativePath: string,
  ): Promise<Record<string, string | number | undefined>> {
    const filename = path.posix.basename(relativePath);
    const ext = path.posix.extname(filename).slice(1).toLowerCase() || "bin";
    const base: Record<string, string | number | undefined> = {
      filename,
      ext,
      title: path.posix.basename(filename, path.posix.extname(filename)),
    };
    if (!workType || !workId) return base;

    if (workType === "book") {
      const r = (
        await this.db.$client.query<{ title: string; author: string | null }>(
          `SELECT b.title,
                  (SELECT a.name FROM book_authors a WHERE a.book_id = b.id ORDER BY a.sort_order LIMIT 1) author
           FROM books b WHERE b.id = $1`,
          [workId],
        )
      ).rows[0];
      if (r) {
        base.title = r.title;
        base.author = r.author ?? undefined;
      }
    } else if (workType === "audiobook") {
      const r = (
        await this.db.$client.query<{ title: string; author: string | null }>(
          `SELECT a.title,
                  (SELECT au.name FROM audiobook_authors au WHERE au.audiobook_id = a.id ORDER BY au.sort_order LIMIT 1) author
           FROM audiobooks a WHERE a.id = $1`,
          [workId],
        )
      ).rows[0];
      if (r) {
        base.title = r.title;
        base.author = r.author ?? undefined;
      }
    } else if (workType === "album") {
      const r = (
        await this.db.$client.query<{ title: string; artist: string | null }>(
          `SELECT a.title,
                  (SELECT ar.name FROM album_artists aa JOIN music_artists ar ON ar.id = aa.artist_id WHERE aa.album_id = a.id ORDER BY aa.sort_order LIMIT 1) artist
           FROM albums a WHERE a.id = $1`,
          [workId],
        )
      ).rows[0];
      if (r) {
        base.album = r.title;
        base.title = r.title;
        base.artist = r.artist ?? undefined;
      }
    } else if (workType === "movie") {
      const r = (
        await this.db.$client.query<{
          title: string;
          release_date: string | null;
        }>("SELECT title, release_date FROM movies WHERE id = $1", [workId])
      ).rows[0];
      if (r) {
        base.title = r.title;
        base.year = r.release_date?.slice(0, 4);
      }
    } else if (workType === "tv_episode") {
      const r = (
        await this.db.$client.query<{
          title: string;
          show_title: string;
          season_number: number;
          episode_number: number;
        }>(
          `SELECT ep.title, sh.title show_title, s.season_number, ep.episode_number
           FROM tv_episodes ep
           JOIN tv_seasons s ON s.id = ep.season_id
           JOIN tv_shows sh ON sh.id = ep.show_id
           WHERE ep.id = $1`,
          [workId],
        )
      ).rows[0];
      if (r) {
        base.title = r.title;
        base.show = r.show_title;
        base.season = r.season_number;
        base.episode = r.episode_number;
      }
    }
    return base;
  }
}
