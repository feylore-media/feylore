import type { FastifyInstance } from "fastify";
import type { AppContext } from "../context.js";
import { requireAuth } from "./auth-hooks.js";
import { PERMISSIONS } from "../../shared/permissions.js";
import {
  ValidationError,
  NotFoundError,
  ConflictError,
} from "../../shared/errors.js";
import { z } from "zod";
import { createHash } from "node:crypto";
import path from "node:path";
import { TaskOperations } from "../modules/jobs/operations.js";
import { listStorageLocationsForAdmin } from "../modules/storage/admin-service.js";
import { MEDIA_MODULE_IDS } from "../../shared/media-modules.js";
import { FEATURE_MODULE_IDS } from "../../shared/feature-modules.js";
export const adminFingerprint = (value: unknown) =>
  createHash("sha256").update(JSON.stringify(value)).digest("hex");
export function registerAdministrationRoutes(
  app: FastifyInstance,
  ctx: AppContext,
) {
  const authorize = (
    request: Parameters<typeof requireAuth>[0],
    write = false,
    storage = false,
  ) => {
    const user = requireAuth(request);
    ctx.authz.require(
      user,
      write
        ? PERMISSIONS.SYSTEM_SETTINGS_WRITE
        : PERMISSIONS.SYSTEM_SETTINGS_READ,
    );
    if (storage)
      ctx.authz.require(
        user,
        write ? PERMISSIONS.STORAGE_WRITE : PERMISSIONS.STORAGE_READ,
      );
    return user;
  };
  const moduleImpact = async (enabled: string[]) => {
    const modules = await ctx.systemSettings.listModulesWithState();
    const disabled = modules
      .filter((m) => m.enabled && !enabled.includes(m.id))
      .map((m) => m.id);
    const mapped = disabled.flatMap((id) =>
      id === "video"
        ? ["video", "movies", "tv"]
        : id === "audiobooks"
          ? ["audiobooks", "podcasts"]
          : [id],
    );
    const tasks = ctx.jobs.execution.registry
      .list()
      .filter(
        (d) =>
          d.modules?.some((m) => disabled.includes(m as never)) ||
          d.key.startsWith("ingest."),
      );
    const schedules = await ctx.db.$client.query(
      "SELECT id,name,task,revision FROM task_schedules WHERE enabled AND task=ANY($1::text[]) ORDER BY id LIMIT 101",
      [tasks.map((t) => t.key)],
    );
    const active = await ctx.db.$client.query(
      "SELECT count(*)::int count FROM job_runs j LEFT JOIN ingest_items i ON i.id=j.correlation_id WHERE j.status IN ('queued','running') AND (i.policy_snapshot->>'module'=ANY($1::text[]) OR j.type=ANY($2::text[]))",
      [
        mapped,
        tasks.filter((d) => !d.key.startsWith("ingest.")).map((t) => t.key),
      ],
    );
    const profiles = (await ctx.processing.getProfiles()).profiles
      .filter(
        (p) =>
          p.enabled &&
          (!p.modules.length || p.modules.some((m) => mapped.includes(m))),
      )
      .map((p) => ({ id: p.id, version: p.version }));
    const state = {
      modules,
      profiles,
      disabled,
      requested: [...enabled].sort(),
      schedules: schedules.rows,
    };
    return {
      token: adminFingerprint(state),
      disabled,
      activeOperations: active.rows[0].count,
      schedules: schedules.rows.slice(0, 100),
      moreSchedules: schedules.rows.length > 100,
      profiles,
      capabilities: ctx.ingest.capabilities
        .list()
        .filter((c) => c.modules.some((m) => mapped.includes(m)))
        .map((c) => ({
          id: c.id,
          available: c.available,
          reason: c.unavailableReason ?? null,
        })),
    };
  };
  app.post("/api/v1/admin/system/modules/preview", async (request) => {
    authorize(request);
    const body = z
      .object({
        enabled: z
          .array(z.enum([...MEDIA_MODULE_IDS, ...FEATURE_MODULE_IDS]))
          .min(1),
      })
      .strict()
      .parse(request.body);
    return { data: await moduleImpact(body.enabled) };
  });
  app.patch("/api/v1/admin/system/modules", async (request) => {
    const user = authorize(request, true);
    const body = z
      .object({
        enabled: z
          .array(z.enum([...MEDIA_MODULE_IDS, ...FEATURE_MODULE_IDS]))
          .min(1),
        token: z.string().length(64),
      })
      .strict()
      .parse(request.body);
    const client = await ctx.db.$client.connect();
    try {
      await client.query("BEGIN");
      await client.query("SELECT pg_advisory_xact_lock(1178949965)");
      const impact = await moduleImpact(body.enabled);
      if (impact.token !== body.token)
        throw new ConflictError("Module configuration changed; preview again");
      for (const [key, ids] of [
        ["modules.enabled", MEDIA_MODULE_IDS],
        ["feature_modules.enabled", FEATURE_MODULE_IDS],
      ] as const)
        await client.query(
          "INSERT INTO system_settings(key,value) VALUES($1,$2) ON CONFLICT(key) DO UPDATE SET value=excluded.value,updated_at=now()",
          [
            key,
            {
              enabled: body.enabled.filter((id) =>
                (ids as readonly string[]).includes(id),
              ),
            },
          ],
        );
      await client.query("COMMIT");
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
    await ctx.audit.log(user.id, "system.modules.updated", {
      enabled: body.enabled,
    });
    await ctx.presenceRealtime.publishAllWatched("module_disabled");
    return { data: await ctx.systemSettings.listModulesWithState() };
  });
  app.put("/api/v1/ingest/upload-limits", async (request) => {
    const user = authorize(request, true);
    const body = z
      .object({ maxUploadFiles: z.number().int().min(1).max(1000) })
      .strict()
      .parse(request.body);
    await ctx.db.$client.query(
      "INSERT INTO system_settings(key,value) VALUES('ingest.browser-upload',$1) ON CONFLICT(key) DO UPDATE SET value=excluded.value,updated_at=now()",
      [body],
    );
    await ctx.audit.log(user.id, "ingest.browser-limit.updated", body);
    return { data: await ctx.ingest.getUploadLimits() };
  });
  app.get("/api/v1/admin/system/timezone", async (request) => {
    authorize(request);
    const value = await new TaskOperations(ctx.db, ctx.jobs).settings();
    const schedules = await ctx.db.$client.query(
      "SELECT count(*)::int count FROM task_schedules",
    );
    return {
      data: {
        timezone: value.timezone,
        revision: value.revision,
        schedules: schedules.rows[0].count,
      },
    };
  });
  app.put("/api/v1/admin/system/timezone", async (request) => {
    const user = authorize(request, true);
    const body = z
      .object({ timezone: z.string(), revision: z.number().int() })
      .strict()
      .parse(request.body);
    const ops = new TaskOperations(ctx.db, ctx.jobs);
    const current = await ops.settings();
    const saved = await ops.saveSettings({ ...current, ...body });
    await ctx.audit.log(user.id, "system.timezone.updated", {
      timezone: saved.timezone,
    });
    return { data: { timezone: saved.timezone, revision: saved.revision } };
  });
  const mountImpact = async (
    id: string,
    executor: Pick<AppContext["db"]["$client"], "query"> = ctx.db.$client,
  ) => {
    const row = (
      await executor.query("SELECT * FROM storage_locations WHERE id=$1", [id])
    ).rows[0];
    if (!row) throw new NotFoundError("Mount not found");
    const references = [] as { kind: string; count: number }[];
    const constraints = (
      await executor.query(
        "SELECT c.conrelid::regclass::text relation,a.attname column FROM pg_constraint c JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=c.conkey[1] WHERE c.contype='f' AND c.confrelid='storage_locations'::regclass AND cardinality(c.conkey)=1",
      )
    ).rows;
    const quote = (s: string) => '"' + s.replaceAll('"', '""') + '"';
    for (const c of constraints) {
      const count = Number(
        (
          await executor.query(
            `SELECT count(*) count FROM ${c.relation.split(".").map(quote).join(".")} WHERE ${quote(c.column)}=$1`,
            [id],
          )
        ).rows[0].count,
      );
      if (count) references.push({ kind: c.relation, count });
    }
    const profiles = (await ctx.processing.getProfiles()).profiles
      .filter((p) => JSON.stringify(p).includes(id))
      .map((p) => ({ id: p.id, version: p.version }));
    const settings = Number(
      (
        await executor.query(
          "SELECT count(*) count FROM system_settings WHERE key<>'ingestion.profiles.v1' AND value::text LIKE '%'||$1||'%'",
          [id],
        )
      ).rows[0].count,
    );
    const configured = Object.entries(ctx.config).some(
      ([key, value]) =>
        key.endsWith("_ROOT") &&
        typeof value === "string" &&
        path.resolve(value) === path.resolve(row.root_path),
    );
    const state = {
      revision: row.revision,
      references,
      profiles,
      settings,
      configured,
    };
    return {
      ...state,
      token: adminFingerprint(state),
      canRemove:
        !references.length && !profiles.length && !settings && !configured,
    };
  };
  app.get("/api/v1/storage/locations/:id/detail", async (request) => {
    authorize(request, false, true);
    const { id } = z.object({ id: z.uuid() }).parse(request.params);
    const data = (
      await listStorageLocationsForAdmin(ctx.db, ctx.files, { id })
    ).find((r) => r.id === id);
    if (!data) throw new NotFoundError("Mount not found");
    const impact = await mountImpact(id);
    const libraries = (
      await ctx.db.$client.query(
        "SELECT DISTINCT l.id,l.name,l.intended_domain FROM libraries l LEFT JOIN library_storage_locations a ON a.library_id=l.id WHERE l.storage_location_id=$1 OR a.storage_location_id=$1 ORDER BY l.name LIMIT 100",
        [id],
      )
    ).rows;
    const sources = (
      await ctx.db.$client.query(
        "SELECT id,name,enabled,recursive FROM ingest_roots WHERE storage_location_id=$1 LIMIT 100",
        [id],
      )
    ).rows;
    return { data: { ...data, impact, libraries, sources } };
  });
  app.get("/api/v1/storage/locations/:id/impact", async (request) => {
    authorize(request, false, true);
    const { id } = z.object({ id: z.uuid() }).parse(request.params);
    return { data: await mountImpact(id) };
  });
  app.delete("/api/v1/storage/locations/:id", async (request) => {
    const user = authorize(request, true, true);
    const { id } = z.object({ id: z.uuid() }).parse(request.params);
    const { token } = z
      .object({ token: z.string().length(64) })
      .strict()
      .parse(request.body);
    const client = await ctx.db.$client.connect();
    try {
      await client.query("BEGIN");
      await client.query("SELECT pg_advisory_xact_lock(1178949965)");
      await client.query(
        "SELECT id FROM storage_locations WHERE id=$1 FOR UPDATE",
        [id],
      );
      const impact = await mountImpact(id, client);
      if (impact.token !== token)
        throw new ConflictError("Mount impact changed; preview again");
      if (!impact.canRemove)
        throw new ValidationError(
          "Referenced or deployment-configured mounts must be disabled instead of removed",
        );
      await client.query("DELETE FROM storage_locations WHERE id=$1", [id]);
      await client.query("COMMIT");
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
    await ctx.files.loadStorageLocations();
    await ctx.audit.log(user.id, "storage.removed", { resourceId: id });
    return { data: { id } };
  });
}
