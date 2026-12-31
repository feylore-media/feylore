import fs from "node:fs/promises";
import { createWriteStream } from "node:fs";
import os from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { pipeline } from "node:stream/promises";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { AppContext } from "../context.js";
import { requireAuth } from "./auth-hooks.js";
import { registerIndexedImport } from "./indexed-import.js";
import { PERMISSIONS } from "../../shared/permissions.js";
import {
  createWatchRootSchema,
  updateWatchRootSchema,
  indexedImportRequestSchema,
  intakeModuleSchema,
  intakeOptionsSchema,
  intakeOutcomeSchema,
  intakePresetSchema,
  scanFolderRequestSchema,
} from "../../shared/intake.js";
import { JOB_TYPES } from "../modules/jobs/types.js";
import { NotFoundError, ValidationError } from "../../shared/errors.js";
import { normalizeRelativePath } from "../security/paths.js";

const DEFAULT_UPLOAD_LIMITS = {
  maxFileBytes: 512 * 1024 * 1024,
  maxFilesPerRequest: 25,
};

export async function registerIntakeRoutes(
  app: FastifyInstance,
  ctx: AppContext,
) {
  registerIndexedImport(app, ctx);

  // User-facing Import Activity (ordinary users see their own import results without admin access)
  app.get("/api/v1/intake/activity", async (request) => {
    const user = requireAuth(request);
    const query = z
      .object({
        limit: z.coerce.number().int().min(1).max(200).default(50),
        outcome: intakeOutcomeSchema.optional(),
        module: intakeModuleSchema.optional(),
        all: z.coerce.boolean().default(false),
      })
      .parse(request.query);
    const includeAllUsers =
      query.all && ctx.authz.can(user, PERMISSIONS.SYSTEM_SETTINGS_READ);
    const items = await ctx.intake.activity.listForUser(user.id, {
      limit: query.limit,
      outcome: query.outcome,
      module: query.module,
      includeAllUsers,
    });
    return { data: items };
  });

  app.delete("/api/v1/intake/activity", async (request) => {
    const user = requireAuth(request);
    const deleted = await ctx.intake.activity.clearForUser(user.id);
    return { data: { deleted } };
  });

  // Libraries available for upload/intake (accessible to any user with ingest.write/read or libraries.read)
  app.get("/api/v1/intake/libraries", async (request) => {
    const user = requireAuth(request);
    if (
      !ctx.authz.can(user, PERMISSIONS.INGEST_WRITE) &&
      !ctx.authz.can(user, PERMISSIONS.INGEST_READ) &&
      !ctx.authz.can(user, PERMISSIONS.LIBRARIES_READ)
    ) {
      ctx.authz.require(user, PERMISSIONS.INGEST_WRITE);
    }
    const rows = (
      await ctx.db.$client.query<{
        id: string;
        name: string;
        contentType: string;
        intendedDomain: string | null;
      }>(
        `SELECT id, name, content_type "contentType", intended_domain "intendedDomain"
         FROM libraries
         WHERE enabled = true
         ORDER BY name`,
      )
    ).rows;
    return { data: rows };
  });

  // Simple Intake Presets (built-in + user-defined)
  app.get("/api/v1/intake/presets", async (request) => {
    requireAuth(request);
    return { data: await ctx.intake.settings.listPresets() };
  });

  app.put("/api/v1/intake/presets/:id", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.INGEST_WRITE);
    const { id } = z
      .object({ id: z.string().min(1).max(64) })
      .parse(request.params);
    const body = intakePresetSchema
      .omit({ id: true, builtIn: true })
      .parse(request.body);
    const saved = await ctx.intake.settings.saveCustomPreset({ id, ...body });
    return { data: saved };
  });

  app.delete("/api/v1/intake/presets/:id", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.INGEST_WRITE);
    const { id } = z
      .object({ id: z.string().min(1).max(64) })
      .parse(request.params);
    await ctx.intake.settings.deleteCustomPreset(id);
    return { data: { deleted: true } };
  });

  // Browser upload -> single lightweight intake path -> synchronous temp cleanup
  app.post("/api/v1/intake/upload", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.INGEST_WRITE);

    const query = z
      .object({
        libraryId: z.string().uuid().optional(),
        presetId: z.string().max(64).optional(),
      })
      .parse(request.query);

    let libraryId = query.libraryId;
    let presetId = query.presetId;
    let optionsOverride: Record<string, unknown> = {};
    const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), "feylore-upload-"));
    const uploaded: Array<{ fullPath: string; filename: string }> = [];

    try {
      const parts = request.parts();
      for await (const part of parts) {
        if (part.type === "field") {
          const val = String(part.value ?? "");
          if (part.fieldname === "libraryId" && val) libraryId = val;
          else if (part.fieldname === "presetId" && val) presetId = val;
          else if (part.fieldname === "options" && val) {
            optionsOverride = JSON.parse(val) as Record<string, unknown>;
          }
          continue;
        }
        const safeBase = path.basename(part.filename || "upload.bin");
        const dest = path.join(tempDir, `${randomUUID()}-${safeBase}`);
        await pipeline(part.file, createWriteStream(dest));
        uploaded.push({ fullPath: dest, filename: safeBase });
      }

      if (!libraryId) {
        throw new ValidationError("libraryId is required for upload");
      }
      if (!uploaded.length) {
        throw new ValidationError("At least one file is required");
      }

      const parsedOptions = intakeOptionsSchema
        .partial()
        .parse(optionsOverride);
      const results = [];
      for (const file of uploaded) {
        const res = await ctx.intake.registerFile({
          userId: user.id,
          libraryId,
          sourceKind: "upload",
          localFullPath: file.fullPath,
          originalFilename: file.filename,
          presetId,
          options: parsedOptions,
        });
        results.push(res);
      }

      return { data: { items: results } };
    } finally {
      await fs.rm(tempDir, { recursive: true, force: true }).catch(() => {});
    }
  });

  // Folder scan (sync for immediate feedback, or async via intake.scan job for large libraries)
  app.post("/api/v1/intake/scan", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.INGEST_WRITE);
    const body = scanFolderRequestSchema.parse(request.body);

    if (body.async) {
      const jobId = await ctx.jobs.enqueue(
        JOB_TYPES.INTAKE_SCAN,
        {
          userId: user.id,
          storageLocationId: body.storageLocationId,
          libraryId: body.targetLibraryId,
          relativePath: body.relativePath,
          presetId: body.presetId,
          options: body.options,
        },
        { actorUserId: user.id, trigger: "manual" },
      );
      return { data: { jobId, async: true } };
    }

    const summary = await ctx.intake.scanDirectory({
      userId: user.id,
      libraryId: body.targetLibraryId,
      storageLocationId: body.storageLocationId,
      relativePath: body.relativePath,
      sourceKind: "scan",
      presetId: body.presetId,
      options: body.options,
    });
    return { data: summary };
  });

  // Indexed file import -> same lightweight intake path
  app.post("/api/v1/intake/indexed", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.INGEST_WRITE);
    const body = indexedImportRequestSchema.parse(request.body);
    const items = [];
    for (const rel of body.relativePaths) {
      const normalized = normalizeRelativePath(rel);
      items.push(
        await ctx.intake.registerFile({
          userId: user.id,
          libraryId: body.targetLibraryId,
          sourceKind: "indexed",
          sourceStorageLocationId: body.storageLocationId,
          sourceRelativePath: normalized,
          originalFilename: path.posix.basename(normalized),
          presetId: body.presetId,
          options: body.options,
        }),
      );
    }
    return { data: { items } };
  });

  // Watched & Scanned Folder Roots
  app.get("/api/v1/intake/watch-roots", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.INGEST_READ);
    const isAdmin = ctx.authz.can(user, PERMISSIONS.SYSTEM_SETTINGS_READ);
    const rows = (
      await ctx.db.$client.query(
        `SELECT id, owner_user_id, storage_location_id, target_library_id,
                relative_path, mode, enabled, preset_id, options,
                last_scanned_at, created_at
         FROM library_watch_roots
         WHERE ($1::boolean OR owner_user_id = $2)
         ORDER BY created_at DESC`,
        [isAdmin, user.id],
      )
    ).rows;
    return {
      data: rows.map((r) => ({
        id: r.id,
        ownerUserId: r.owner_user_id,
        storageLocationId: r.storage_location_id,
        targetLibraryId: r.target_library_id,
        relativePath: r.relative_path,
        mode: r.mode,
        enabled: r.enabled,
        presetId: r.preset_id,
        options: r.options ?? undefined,
        lastScannedAt: r.last_scanned_at
          ? new Date(r.last_scanned_at).toISOString()
          : null,
        createdAt: new Date(r.created_at).toISOString(),
      })),
    };
  });

  app.post("/api/v1/intake/watch-roots", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.INGEST_WRITE);
    const body = createWatchRootSchema.parse(request.body);
    const rel = body.relativePath
      ? normalizeRelativePath(body.relativePath)
      : "";
    const id = randomUUID();
    await ctx.db.$client.query(
      `INSERT INTO library_watch_roots(
         id, owner_user_id, storage_location_id, target_library_id,
         relative_path, mode, enabled, preset_id, options
       ) VALUES($1, $2, $3, $4, $5, $6, $7, $8, $9::jsonb)`,
      [
        id,
        user.id,
        body.storageLocationId,
        body.targetLibraryId,
        rel,
        body.mode,
        body.enabled,
        body.presetId ?? null,
        body.options ? JSON.stringify(body.options) : null,
      ],
    );
    await ctx.intakeWatcher.sync().catch(() => {});
    return { data: { id } };
  });

  app.patch("/api/v1/intake/watch-roots/:id", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.INGEST_WRITE);
    const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
    const patch = updateWatchRootSchema.parse(request.body);
    const res = await ctx.db.$client.query(
      `UPDATE library_watch_roots
       SET enabled = COALESCE($2, enabled),
           mode = COALESCE($3, mode),
           preset_id = COALESCE($4, preset_id),
           options = COALESCE($5::jsonb, options),
           updated_at = now()
       WHERE id = $1 AND (owner_user_id = $6 OR $7::boolean)
       RETURNING id`,
      [
        id,
        patch.enabled ?? null,
        patch.mode ?? null,
        patch.presetId ?? null,
        patch.options ? JSON.stringify(patch.options) : null,
        user.id,
        ctx.authz.can(user, PERMISSIONS.SYSTEM_SETTINGS_WRITE),
      ],
    );
    if (!res.rowCount) throw new NotFoundError("Watch root not found");
    await ctx.intakeWatcher.sync().catch(() => {});
    return { data: { id } };
  });

  app.delete("/api/v1/intake/watch-roots/:id", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.INGEST_WRITE);
    const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
    const res = await ctx.db.$client.query(
      `DELETE FROM library_watch_roots
       WHERE id = $1 AND (owner_user_id = $2 OR $3::boolean)`,
      [id, user.id, ctx.authz.can(user, PERMISSIONS.SYSTEM_SETTINGS_WRITE)],
    );
    if (!res.rowCount) throw new NotFoundError("Watch root not found");
    await ctx.intakeWatcher.sync().catch(() => {});
    return { data: { deleted: true } };
  });

  app.post("/api/v1/intake/watch-roots/:id/scan", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.INGEST_WRITE);
    const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
    const row = (
      await ctx.db.$client.query(
        `SELECT * FROM library_watch_roots
         WHERE id = $1 AND (owner_user_id = $2 OR $3::boolean)`,
        [id, user.id, ctx.authz.can(user, PERMISSIONS.SYSTEM_SETTINGS_WRITE)],
      )
    ).rows[0];
    if (!row) throw new NotFoundError("Watch root not found");

    const summary = await ctx.intake.scanDirectory({
      userId: row.owner_user_id,
      libraryId: row.target_library_id,
      storageLocationId: row.storage_location_id,
      relativePath: row.relative_path,
      sourceKind: "scan",
      presetId: row.preset_id,
      options: row.options ?? undefined,
    });
    await ctx.db.$client.query(
      "UPDATE library_watch_roots SET last_scanned_at = now() WHERE id = $1",
      [id],
    );
    return { data: summary };
  });

  // Upload limits
  app.get("/api/v1/intake/upload-limits", async (request) => {
    requireAuth(request);
    const row = (
      await ctx.db.$client.query(
        "SELECT value FROM system_settings WHERE key='intake.upload-limits'",
      )
    ).rows[0]?.value;
    return { data: { ...DEFAULT_UPLOAD_LIMITS, ...(row ?? {}) } };
  });

  app.put("/api/v1/intake/upload-limits", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.SYSTEM_SETTINGS_WRITE);
    const body = z
      .object({
        maxFileBytes: z
          .number()
          .int()
          .min(1024 * 1024)
          .max(10 * 1024 ** 3),
        maxFilesPerRequest: z.number().int().min(1).max(200),
      })
      .parse(request.body);
    await ctx.db.$client.query(
      `INSERT INTO system_settings(key, value, updated_at)
       VALUES('intake.upload-limits', $1::jsonb, now())
       ON CONFLICT(key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`,
      [JSON.stringify(body)],
    );
    return { data: body };
  });
}
