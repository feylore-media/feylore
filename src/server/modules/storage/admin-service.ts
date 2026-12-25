import { constants } from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import { eq, and, gt, asc, ilike } from "drizzle-orm";
import type { Database } from "../../db/client.js";
import * as schema from "../../db/schema.js";
import type { FileService } from "../files/service.js";
import {
  NotFoundError,
  ValidationError,
  ConflictError,
} from "../../../shared/errors.js";

export type StorageLocationHealth = {
  exists: boolean;
  readable: boolean;
  writable: boolean;
  error?: string;
};

export type StorageLocationAdminView = {
  id: string;
  name: string;
  kind: (typeof schema.storageKindEnum.enumValues)[number];
  rootPath: string;
  roles: string[];
  modules: string[];
  watchEnabled: boolean;
  operations: import("../../../shared/storage-policy.js").MountOperations;
  createdAt: Date;
  hashEnabled: boolean;
  processingEnabled: boolean;
  externalManager: string | null;
  revision: number;
  capacity: { total: number; free: number } | null;
  health: StorageLocationHealth;
};

async function probeHealth(
  files: FileService,
  location: typeof schema.storageLocations.$inferSelect,
): Promise<StorageLocationHealth> {
  await files.loadStorageLocations();

  try {
    const adapter = files.getStorageService().getAdapter(location.id);
    await adapter.stat(".");
    const rootPath = await adapter.resolve(".");

    let readable = false;
    let writable = false;
    try {
      await fs.access(rootPath, constants.R_OK);
      readable = true;
    } catch {
      readable = false;
    }

    if (location.kind === "read_only" || !location.operations.write) {
      writable = false;
    } else {
      try {
        await fs.access(rootPath, constants.W_OK);
        writable = true;
      } catch {
        writable = false;
      }
    }

    return { exists: true, readable, writable };
  } catch (err) {
    return {
      exists: false,
      readable: false,
      writable: false,
      error: err instanceof Error ? err.message : "Unknown error",
    };
  }
}

export async function listStorageLocationsForAdmin(
  db: Database,
  files: FileService,
  options: { id?: string; q?: string; cursor?: string; limit?: number } = {},
): Promise<StorageLocationAdminView[]> {
  const rows = await db
    .select()
    .from(schema.storageLocations)
    .where(
      and(
        options.id ? eq(schema.storageLocations.id, options.id) : undefined,
        options.q
          ? ilike(schema.storageLocations.name, "%" + options.q + "%")
          : undefined,
        options.cursor
          ? gt(schema.storageLocations.id, options.cursor)
          : undefined,
      ),
    )
    .orderBy(asc(schema.storageLocations.id))
    .limit(options.limit ?? 256);
  const assignments = (
    await db.$client.query(
      `SELECT l.storage_location_id storage_id,l.content_type::text module,l.intended_domain FROM libraries l WHERE l.storage_location_id=ANY($1::uuid[]) UNION ALL SELECT a.storage_location_id,l.content_type::text,l.intended_domain FROM library_storage_locations a JOIN libraries l ON l.id=a.library_id WHERE a.storage_location_id=ANY($1::uuid[])`,
      [rows.map((r) => r.id)],
    )
  ).rows;
  const intake = (
    await db.$client.query(
      "SELECT storage_location_id id FROM library_watch_roots WHERE storage_location_id=ANY($1::uuid[])",
      [rows.map((r) => r.id)],
    )
  ).rows;
  const results: StorageLocationAdminView[] = [];

  for (const row of rows) {
    results.push({
      id: row.id,
      name: row.name,
      kind: row.kind,
      rootPath: row.rootPath,
      watchEnabled: row.watchEnabled,
      operations:
        row.kind === "managed"
          ? row.operations
          : { write: false, move: false, delete: false, hardlink: false },
      roles: [
        ...(assignments.some((a) => a.storage_id === row.id)
          ? ["library"]
          : []),
        ...(intake.some((a) => a.id === row.id) ? ["ingest"] : []),
        ...(!assignments.some((a) => a.storage_id === row.id) &&
        !intake.some((a) => a.id === row.id)
          ? ["unassigned"]
          : []),
      ],
      modules: [
        ...new Set(
          assignments
            .filter((a) => a.storage_id === row.id)
            .map(
              (a) =>
                a.intended_domain ??
                (a.module === "book"
                  ? "books"
                  : a.module === "audiobook"
                    ? "audiobooks"
                    : a.module),
            ),
        ),
      ],
      createdAt: row.createdAt,
      hashEnabled: row.hashEnabled,
      processingEnabled: row.processingEnabled,
      externalManager: row.externalManager,
      revision: row.revision,
      capacity: await fs.statfs(row.rootPath).then(
        (s) => ({ total: s.blocks * s.bsize, free: s.bavail * s.bsize }),
        () => null,
      ),
      health: await probeHealth(files, row),
    });
  }

  return results;
}

export async function patchStorageLocation(
  db: Database,
  id: string,
  patch: {
    name?: string;
    watchEnabled?: boolean;
    revision?: number;
    hashEnabled?: boolean;
    processingEnabled?: boolean;
    externalManager?: string | null;
    operations?: import("../../../shared/storage-policy.js").MountOperations;
  },
) {
  const existing = await db.query.storageLocations.findFirst({
    where: eq(schema.storageLocations.id, id),
  });
  if (!existing) throw new NotFoundError("Storage location not found");

  if (existing.kind === "managed" && patch.hashEnabled === false)
    throw new ValidationError("Managed storage requires integrity hashing");
  if (
    existing.kind !== "managed" &&
    patch.operations &&
    (patch.operations.write ||
      patch.operations.move ||
      patch.operations.delete ||
      patch.operations.hardlink)
  )
    throw new ValidationError(
      "External and read-only sources cannot permit mutation",
    );
  const { revision, ...changes } = patch;
  const rows = await db.$client.query(
    `UPDATE storage_locations SET name=coalesce($2,name),watch_enabled=coalesce($3,watch_enabled),operations=coalesce($4,operations),hash_enabled=coalesce($5,hash_enabled),processing_enabled=coalesce($6,processing_enabled),external_manager=CASE WHEN $7 THEN $8 ELSE external_manager END,revision=revision+1,updated_at=now() WHERE id=$1 AND ($9::int IS NULL OR revision=$9) RETURNING id`,
    [
      id,
      changes.name ?? null,
      changes.watchEnabled ?? null,
      changes.operations ?? null,
      changes.hashEnabled ?? null,
      changes.processingEnabled ?? null,
      Object.hasOwn(changes, "externalManager"),
      changes.externalManager ?? null,
      revision ?? null,
    ],
  );
  if (!rows.rowCount)
    throw new ConflictError("Mount changed; reload before saving");
  if (changes.processingEnabled === false)
    await db.$client.query(
      "UPDATE library_watch_roots SET enabled=false WHERE storage_location_id=$1",
      [id],
    );
}

/** Registration inspects existing roots; it never creates a missing mount. */
export async function validateStorageRoot(db: Database, rootPath: string) {
  if (!path.isAbsolute(rootPath))
    throw new ValidationError("Mount path must be absolute");
  let canonical: string;
  try {
    canonical = await fs.realpath(rootPath);
    if (!(await fs.stat(canonical)).isDirectory()) throw new Error();
    await fs.access(canonical, constants.R_OK);
  } catch {
    throw new ValidationError("Mount root is unavailable or unreadable");
  }
  const roots = await db.$client.query(
    "SELECT root_path FROM storage_locations",
  );
  for (const row of roots.rows) {
    const other = await fs
      .realpath(row.root_path)
      .catch(() => path.resolve(row.root_path));
    const relation = path.relative(other, canonical),
      reverse = path.relative(canonical, other);
    const inside = (value: string) =>
      value === "" ||
      (!value.startsWith(".." + path.sep) &&
        value !== ".." &&
        !path.isAbsolute(value));
    if (inside(relation) || inside(reverse))
      throw new ValidationError("Mount root overlaps a registered mount");
  }
  return canonical;
}
