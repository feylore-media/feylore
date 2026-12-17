import { executionScope } from "../../db/execution-fence.js";
import path from "node:path";
import fs from "node:fs/promises";
import type pg from "pg";
import { createHash } from "node:crypto";
import { eq, and } from "drizzle-orm";
import type { Database } from "../../db/client.js";
import * as schema from "../../db/schema.js";
import { generateId } from "../../security/crypto.js";
import { StorageAdapter, StorageService } from "../storage/adapter.js";
import { ForbiddenError, NotFoundError } from "../../../shared/errors.js";
import { normalizeRelativePath } from "../../security/paths.js";

type DetachHandler = (fileId: string) => Promise<void>;

export class FileReferenceRegistry {
  private handlers: DetachHandler[] = [];

  register(handler: DetachHandler) {
    this.handlers.push(handler);
  }

  async notifyDetach(fileId: string) {
    for (const handler of this.handlers) {
      await handler(fileId);
    }
  }
}

export class FileService {
  constructor(
    private readonly db: Database,
    private readonly storage: StorageService,
    private readonly registry: FileReferenceRegistry,
  ) {}

  getStorageService() {
    return this.storage;
  }

  async loadStorageLocations() {
    const locations = await this.db.select().from(schema.storageLocations);
    this.storage.clear();
    for (const loc of locations) {
      this.storage.register({
        id: loc.id,
        name: loc.name,
        kind: loc.kind,
        rootPath: path.resolve(loc.rootPath),
        hashEnabled: loc.hashEnabled,
        operations: loc.operations,
      });
    }
    return locations;
  }

  async getFile(id: string) {
    const file = await this.db.query.files.findFirst({
      where: eq(schema.files.id, id),
    });
    if (!file) throw new NotFoundError("File not found");
    if (
      await this.isReservedDestination(
        file.storageLocationId,
        file.relativePath,
      )
    )
      throw new NotFoundError("File is awaiting verified publication");
    return file;
  }

  async isReservedDestination(
    storageId: string,
    relativePath: string,
  ): Promise<boolean> {
    return !!(
      await this.db.$client.query(
        `SELECT 1 FROM ingestion_transfer_intents t
       LEFT JOIN ingestion_publication_intents p ON p.item_id=t.item_id
       WHERE t.destination_storage_id=$1 AND t.destination_path=$2
         AND p.state IS DISTINCT FROM 'indexed' LIMIT 1`,
        [storageId, relativePath],
      )
    ).rowCount;
  }

  async requireLibraryAccess(
    userId: string,
    fileId: string,
    options?: { allowStorageRead?: boolean },
  ) {
    // 1. Private user profile avatars/banners must never bypass profile privacy via /files/:id*
    const profileAsset = await this.db.$client.query(
      `SELECT id AS owner_user_id FROM users WHERE avatar_file_id = $1
       UNION ALL
       SELECT user_id AS owner_user_id FROM user_profiles WHERE banner_file_id = $1`,
      [fileId],
    );
    if (profileAsset.rows.length > 0) {
      if (profileAsset.rows.some((row) => row.owner_user_id === userId)) {
        return;
      }
      throw new ForbiddenError("Profile asset is not accessible");
    }

    // 2. Local podcast ownership check
    const local = await this.db.$client.query(
      "SELECT sh.local_owner_id FROM representation_files rf JOIN representations r ON r.id=rf.representation_id JOIN creative_work_manifestations m ON m.id=r.manifestation_id JOIN creative_work_expressions e ON e.id=m.expression_id AND e.work_type='podcast_episode' JOIN podcast_episodes ep ON ep.id::text=e.work_id JOIN podcast_shows sh ON sh.id=ep.show_id WHERE rf.file_id=$1 AND sh.local_owner_id IS NOT NULL",
      [fileId],
    );
    if (local.rows.some((row) => row.local_owner_id !== userId))
      throw new ForbiddenError("Local podcast is not in your library");

    // 3. Check representation holdings, work covers, and shared authenticated assets (fail closed)
    const result = await this.db.$client.query(
      `WITH holdings AS (
        SELECT CASE WHEN e.work_type='tv_episode' THEN 'show' ELSE e.work_type END AS target_type,
          (CASE WHEN e.work_type='tv_episode' THEN episode.show_id::text ELSE e.work_id::text END) AS target_id
        FROM representation_files rf
        JOIN representations r ON r.id=rf.representation_id
        JOIN creative_work_manifestations m ON m.id=r.manifestation_id
        JOIN creative_work_expressions e ON e.id=m.expression_id
        LEFT JOIN tv_episodes episode ON e.work_type='tv_episode' AND episode.id::text=e.work_id
        WHERE rf.file_id=$1 AND (e.work_type<>'podcast_episode' OR NOT EXISTS(SELECT 1 FROM podcast_episodes ep JOIN podcast_shows sh ON sh.id=ep.show_id WHERE ep.id::text=e.work_id AND sh.local_owner_id IS NULL))
        UNION ALL
        SELECT 'album'::text, t.album_id::text FROM representation_files rf
        JOIN representations r ON r.id=rf.representation_id AND r.domain_module='music' AND r.manifestation_id IS NULL
        JOIN music_tracks t ON t.representation_id=r.id WHERE rf.file_id=$1
        UNION ALL
        SELECT 'book'::text, b.id::text FROM books b WHERE b.cover_file_id=$1
        UNION ALL
        SELECT e.work_type::text, e.work_id::text FROM creative_work_manifestations m
        JOIN creative_work_expressions e ON e.id=m.expression_id
        WHERE m.cover_file_id=$1
        UNION ALL
        SELECT 'audiobook'::text, a.id::text FROM audiobooks a WHERE a.cover_file_id=$1
        UNION ALL
        SELECT 'movie'::text, mv.id::text FROM movies mv WHERE mv.cover_file_id=$1
        UNION ALL
        SELECT 'show'::text, ts.id::text FROM tv_shows ts WHERE ts.cover_file_id=$1
        UNION ALL
        SELECT 'album'::text, ma.id::text FROM albums ma WHERE ma.cover_file_id=$1
        UNION ALL
        SELECT 'show'::text, s.show_id::text FROM tv_seasons s WHERE s.cover_file_id=$1
        UNION ALL
        SELECT 'show'::text, ep.show_id::text FROM tv_episodes ep WHERE ep.cover_file_id=$1
      ),
      shared_assets AS (
        SELECT 1 FROM people WHERE photo_file_id=$1
        UNION ALL
        SELECT 1 FROM shelves WHERE artwork_file_id=$1
        UNION ALL
        SELECT 1 FROM podcast_shows WHERE cover_file_id=$1 AND local_owner_id IS NULL
        UNION ALL
        SELECT 1 FROM podcast_episodes ep JOIN podcast_shows sh ON sh.id=ep.show_id WHERE ep.cover_file_id=$1 AND sh.local_owner_id IS NULL
        UNION ALL
        SELECT 1 FROM representation_files rf
        JOIN representations r ON r.id=rf.representation_id
        JOIN creative_work_manifestations m ON m.id=r.manifestation_id
        JOIN creative_work_expressions e ON e.id=m.expression_id AND e.work_type='podcast_episode'
        JOIN podcast_episodes ep ON ep.id::text=e.work_id
        JOIN podcast_shows sh ON sh.id=ep.show_id
        WHERE rf.file_id=$1 AND sh.local_owner_id IS NULL
      )
      SELECT
        EXISTS(SELECT 1 FROM holdings) AS has_holdings,
        EXISTS(
          SELECT 1 FROM holdings h
          LEFT JOIN library_memberships lm
            ON lm.target_type=h.target_type AND lm.target_id=h.target_id AND lm.user_id=$2
          LEFT JOIN physical_holdings ph
            ON h.target_type='book' AND ph.work_type='book' AND ph.work_id=h.target_id AND ph.user_id=$2
          WHERE lm.user_id IS NOT NULL OR ph.user_id IS NOT NULL
        ) AS holding_allowed,
        EXISTS(SELECT 1 FROM shared_assets) AS is_shared_asset`,
      [fileId, userId],
    );

    const row = result.rows[0];
    if (row.has_holdings) {
      if (!row.holding_allowed) {
        throw new ForbiddenError("Library membership required");
      }
      return;
    }
    if (row.is_shared_asset) {
      return;
    }
    if (options?.allowStorageRead) {
      return;
    }
    throw new ForbiddenError("Library membership required");
  }

  toPublic(file: typeof schema.files.$inferSelect) {
    const normalized = file.relativePath.replaceAll("\\", "/");
    return {
      id: file.id,
      displayName: path.posix.basename(normalized),
      size: file.size,
      mediaType: file.mediaType,
      checksum: file.checksum,
      mtime: file.mtime?.toISOString() ?? null,
      missingAt: file.missingAt?.toISOString() ?? null,
      createdAt: file.createdAt.toISOString(),
    };
  }

  toStoragePublic(
    file: typeof schema.files.$inferSelect,
    location?: { name: string; kind: string; readOnly?: boolean },
  ) {
    return {
      ...this.toPublic(file),
      storageLocationId: file.storageLocationId,
      relativePath: file.relativePath,
      ...(location
        ? {
            storageLocationName: location.name,
            storageKind: location.kind,
            storageReadOnly: location.readOnly ?? location.kind === "read_only",
          }
        : {}),
    };
  }

  async removeFileRecord(id: string) {
    await this.registry.notifyDetach(id);
    await this.db.delete(schema.files).where(eq(schema.files.id, id));
  }

  async deleteFile(id: string) {
    const file = await this.getFile(id);
    const adapter = this.storage.getAdapter(file.storageLocationId);
    adapter.assertWritable();
    await adapter.delete(file.relativePath);
    await this.registry.notifyDetach(id);
    await this.db.delete(schema.files).where(eq(schema.files.id, id));
  }

  async scanDiscovered(
    storageLocationId: string,
    discovered: {
      relativePath: string;
      size: number;
      mtime: Date;
      mediaType?: string;
      checksum?: string;
    },
  ) {
    if (
      await this.isReservedDestination(
        storageLocationId,
        discovered.relativePath,
      )
    )
      return;
    return this.upsertDiscovered(storageLocationId, discovered);
  }

  async registerVerified(
    client: pg.PoolClient,
    input: typeof schema.files.$inferInsert,
  ) {
    const inserted = await client.query(
      `INSERT INTO files(id,storage_location_id,relative_path,size,checksum,media_type,source_evidence)
       VALUES($1,$2,$3,$4,$5,$6,$7) ON CONFLICT(storage_location_id,relative_path) DO NOTHING RETURNING id`,
      [
        input.id,
        input.storageLocationId,
        input.relativePath,
        input.size,
        input.checksum ?? null,
        input.mediaType ?? null,
        input.sourceEvidence ?? null,
      ],
    );
    if (inserted.rowCount) return String(inserted.rows[0].id);
    const row = (
      await client.query(
        "SELECT f.*,EXISTS(SELECT 1 FROM representation_files rf WHERE rf.file_id=f.id) linked FROM files f WHERE storage_location_id=$1 AND relative_path=$2 FOR UPDATE",
        [input.storageLocationId, input.relativePath],
      )
    ).rows[0];
    if (!row || !input.sourceEvidence)
      throw new Error("Registered destination observation requires review");
    if (row.linked) {
      const same = (
        await client.query(
          "SELECT source_evidence=$2::jsonb same FROM files WHERE id=$1",
          [row.id, input.sourceEvidence],
        )
      ).rows[0]?.same;
      if (!same)
        throw new Error("Registered destination observation requires review");
      return String(row.id);
    }
    await client.query(
      "UPDATE files SET size=$2,checksum=$3,media_type=$4,source_evidence=$5,missing_at=NULL,updated_at=now() WHERE id=$1",
      [
        row.id,
        input.size,
        input.checksum ?? null,
        input.mediaType ?? null,
        input.sourceEvidence,
      ],
    );
    return String(row.id);
  }

  async upsertDiscovered(
    storageLocationId: string,
    discovered: {
      relativePath: string;
      size: number;
      mtime: Date;
      mediaType?: string;
      checksum?: string;
    },
  ) {
    const existing = await this.db.query.files.findFirst({
      where: (f, { and, eq: eqFn }) =>
        and(
          eqFn(f.storageLocationId, storageLocationId),
          eqFn(f.relativePath, discovered.relativePath),
        ),
    });

    if (existing) {
      // Inventory scans must not silently replace the verification evidence of
      // published external media. Changed observations go through ingestion review.
      if (existing.sourceEvidence) return existing.id;
      await this.db
        .update(schema.files)
        .set({
          size: discovered.size,
          mtime: discovered.mtime,
          mediaType: discovered.mediaType,
          checksum: discovered.checksum,
          missingAt: null,
          updatedAt: new Date(),
        })
        .where(eq(schema.files.id, existing.id));
      return existing.id;
    }

    const id = generateId();
    await this.db.insert(schema.files).values({
      id,
      storageLocationId,
      relativePath: discovered.relativePath,
      size: discovered.size,
      mtime: discovered.mtime,
      mediaType: discovered.mediaType,
      checksum: discovered.checksum,
    });
    return id;
  }

  async markMissing(storageLocationId: string, seenPaths: Set<string>) {
    const allFiles = await this.db
      .select()
      .from(schema.files)
      .where(eq(schema.files.storageLocationId, storageLocationId));

    for (const file of allFiles) {
      if (!seenPaths.has(file.relativePath) && !file.missingAt) {
        await this.db
          .update(schema.files)
          .set({ missingAt: new Date(), updatedAt: new Date() })
          .where(eq(schema.files.id, file.id));
      }
    }
  }

  async reconcileExternalPage(storageId: string, cursor?: string, limit = 128) {
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > 256)
      throw new Error("Invalid reconciliation page size");
    const location = (
      await this.db.$client.query(
        "SELECT * FROM storage_locations WHERE id=$1",
        [storageId],
      )
    ).rows[0];
    if (!location || location.kind === "managed")
      return { missing: [], changed: [], nextCursor: null };
    const adapter = new StorageAdapter({
      id: storageId,
      name: location.name,
      kind: location.kind,
      rootPath: location.root_path,
      hashEnabled: location.hash_enabled,
    });
    // Failure to resolve/open the mount is an outage, never evidence that all
    // registered files disappeared. No media or canonical entity is deleted.
    const root = await fs.opendir(await adapter.resolve(""));
    await root.close();
    const rows = (
      await this.db.$client.query(
        "SELECT id,relative_path,source_evidence FROM files WHERE storage_location_id=$1 AND source_evidence IS NOT NULL AND ($2::uuid IS NULL OR id>$2) ORDER BY id LIMIT $3",
        [storageId, cursor ?? null, limit],
      )
    ).rows;
    const missing: string[] = [],
      changed: string[] = [];
    for (const row of rows) {
      const full = await adapter.resolve(row.relative_path);
      let stat;
      try {
        const handle = await fs.open(full, "r");
        try {
          stat = await handle.stat();
        } finally {
          await handle.close();
        }
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
        await this.db.$client.query(
          "UPDATE files SET missing_at=coalesce(missing_at,now()),updated_at=now() WHERE id=$1 AND source_evidence=$2::jsonb",
          [row.id, row.source_evidence],
        );
        missing.push(row.id);
        continue;
      }
      const previous = row.source_evidence;
      if (
        !stat.isFile() ||
        String(stat.dev) !== previous.identity.dev ||
        String(stat.ino) !== previous.identity.ino ||
        stat.birthtimeMs !== previous.identity.birthtimeMs ||
        stat.size !== previous.size ||
        stat.mtimeMs !== previous.mtimeMs ||
        stat.ctimeMs !== previous.ctimeMs
      )
        changed.push(row.id);
      else
        await this.db.$client.query(
          "UPDATE files SET missing_at=NULL WHERE id=$1 AND source_evidence=$2::jsonb",
          [row.id, row.source_evidence],
        );
    }
    return {
      missing,
      changed,
      nextCursor: rows.length === limit ? String(rows.at(-1)!.id) : null,
    };
  }

  async getStream(fileId: string, range?: { start: number; end: number }) {
    const file = await this.getFile(fileId);
    const adapter = this.storage.getAdapter(file.storageLocationId);
    const stream = await adapter.createReadStream(file.relativePath, range);
    return { file, stream };
  }

  async readBuffer(
    fileId: string,
    maxBytes = 64 * 1024 * 1024,
  ): Promise<Buffer> {
    const file = await this.getFile(fileId);
    if (file.size > maxBytes) {
      throw new Error(`File exceeds readBuffer limit (${maxBytes} bytes)`);
    }
    const adapter = this.storage.getAdapter(file.storageLocationId);
    const stream = await adapter.createReadStream(file.relativePath);
    const chunks: Buffer[] = [];
    let total = 0;
    for await (const chunk of stream) {
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      total += buf.length;
      if (total > maxBytes) {
        throw new Error(`File exceeds readBuffer limit (${maxBytes} bytes)`);
      }
      chunks.push(buf);
    }
    return Buffer.concat(chunks);
  }

  async findByRelativePath(storageLocationId: string, relativePath: string) {
    return this.db.query.files.findFirst({
      where: and(
        eq(schema.files.storageLocationId, storageLocationId),
        eq(schema.files.relativePath, normalizeRelativePath(relativePath)),
      ),
    });
  }

  async findSiblingImage(
    sourceRelativePath: string,
    storageLocationId: string,
  ) {
    const dir = path.posix.dirname(sourceRelativePath.replace(/\\/g, "/"));
    const base = path.posix
      .basename(sourceRelativePath)
      .replace(/\.[^.]+$/, "");

    for (const ext of [".jpg", ".jpeg", ".png", ".webp"]) {
      const candidate = normalizeRelativePath(
        dir === "." ? `${base}${ext}` : `${dir}/${base}${ext}`,
      );
      const file = await this.findByRelativePath(storageLocationId, candidate);
      if (file && !file.missingAt) return file;
    }
    return null;
  }

  async getManagedStorageLocationId(): Promise<string | null> {
    const row = await this.db.query.storageLocations.findFirst({
      where: eq(schema.storageLocations.kind, "managed"),
    });
    return row?.id ?? null;
  }

  async storeDerivedFile(input: {
    storageLocationId: string;
    relativePath: string;
    data: Buffer;
    mediaType: string;
  }): Promise<string> {
    const adapter = this.storage.getAdapter(input.storageLocationId);
    adapter.assertWritable();
    await adapter.write(input.relativePath, input.data);

    const stat = await adapter.stat(input.relativePath);
    const sourceEvidence = {
      generated: true,
      producerRunId: executionScope.getStore()?.runId ?? null,
      identity: {
        ino: String(stat.ino),
        dev: String(stat.dev),
        birthtimeMs: stat.birthtimeMs,
      },
      size: stat.size,
      mtimeMs: stat.mtimeMs,
      ctimeMs: stat.ctimeMs,
    };
    const checksum = createHash("sha256").update(input.data).digest("hex");
    const existing = await this.findByRelativePath(
      input.storageLocationId,
      input.relativePath,
    );

    if (existing) {
      await this.db
        .update(schema.files)
        .set({
          size: input.data.length,
          mediaType: input.mediaType,
          checksum,
          sourceEvidence,
          missingAt: null,
          updatedAt: new Date(),
        })
        .where(eq(schema.files.id, existing.id));
      return existing.id;
    }

    const id = generateId();
    await this.db.insert(schema.files).values({
      id,
      storageLocationId: input.storageLocationId,
      relativePath: normalizeRelativePath(input.relativePath),
      size: input.data.length,
      mtime: stat.mtime,
      mediaType: input.mediaType,
      checksum,
      sourceEvidence,
    });
    return id;
  }

  async updateFilePath(
    fileId: string,
    relativePath: string,
    extra?: { checksum?: string; size?: number },
  ) {
    await this.db
      .update(schema.files)
      .set({
        relativePath: normalizeRelativePath(relativePath),
        checksum: extra?.checksum,
        size: extra?.size,
        missingAt: null,
        updatedAt: new Date(),
      })
      .where(eq(schema.files.id, fileId));
  }

  async registerFileAtLocation(input: {
    id?: string;
    requireNew?: boolean;
    storageLocationId: string;
    relativePath: string;
    size: number;
    checksum?: string;
    mediaType?: string;
    mtime?: Date;
  }): Promise<string> {
    const relativePath = normalizeRelativePath(input.relativePath);
    const existing = await this.findByRelativePath(
      input.storageLocationId,
      relativePath,
    );
    if (existing) {
      if (input.requireNew)
        throw new Error("Destination file already registered");
      await this.db
        .update(schema.files)
        .set({
          size: input.size,
          checksum: input.checksum,
          mediaType: input.mediaType,
          missingAt: null,
          updatedAt: new Date(),
        })
        .where(eq(schema.files.id, existing.id));
      return existing.id;
    }

    const id = input.id ?? generateId();
    const adapter = this.storage.getAdapter(input.storageLocationId);
    const stat = await adapter.stat(relativePath);
    await this.db.insert(schema.files).values({
      id,
      storageLocationId: input.storageLocationId,
      relativePath,
      size: input.size,
      mtime: input.mtime ?? stat.mtime,
      mediaType: input.mediaType,
      checksum: input.checksum,
    });
    return id;
  }
}
