import type { FastifyInstance } from "fastify";
import type { AppContext } from "../context.js";
import { requireAuth } from "./auth-hooks.js";
import { PERMISSIONS } from "../../shared/permissions.js";
import { maintenancePolicySchema } from "../../shared/maintenance.js";
import { taskPageSchema } from "../../shared/task-platform.js";
import { MaintenanceReporting } from "../modules/jobs/maintenance-reporting.js";
import { DatabaseBackups } from "../modules/jobs/backups.js";
import { postgresBackupTools } from "../modules/jobs/postgres-tools.js";
import { installMaintenanceSchedules } from "../modules/jobs/maintenance.js";
import { nextOccurrence } from "../modules/jobs/scheduling.js";
import { ConflictError, ValidationError } from "../../shared/errors.js";
import { z } from "zod";

export function registerMaintenanceRoutes(
  app: FastifyInstance,
  ctx: AppContext,
) {
  const reports = new MaintenanceReporting(ctx.db);
  function read(request: Parameters<typeof requireAuth>[0]) {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.JOBS_READ);
    ctx.authz.require(user, PERMISSIONS.SYSTEM_SETTINGS_WRITE);
    return user;
  }
  app.get("/api/v1/task-platform/maintenance/policy", async (request) => {
    read(request);
    const policy = await new DatabaseBackups(ctx).policy();
    const destinations = await ctx.db.$client.query(
      "SELECT id,name,kind,operations->>'write'='true' writable FROM storage_locations ORDER BY name LIMIT 128",
    );
    return {
      data: {
        policy,
        destinations: destinations.rows,
        tools: postgresBackupTools(),
      },
    };
  });
  app.put("/api/v1/task-platform/maintenance/policy", async (request) => {
    const user = read(request);
    ctx.authz.require(user, PERMISSIONS.JOBS_ENQUEUE);
    const policy = maintenancePolicySchema.parse(request.body),
      timezone =
        (
          await ctx.db.$client.query(
            "SELECT value->>'timezone' timezone FROM system_settings WHERE key='tasks.platform.v1'",
          )
        ).rows[0]?.timezone ?? "UTC";
    nextOccurrence(
      { trigger: "cron", cron: policy.backup.cron, timezone },
      new Date(),
    );
    if (policy.backup.enabled) {
      if (!postgresBackupTools().available)
        throw new ValidationError(postgresBackupTools().reason!);
      if (!policy.backup.storageLocationId)
        throw new ValidationError("Select a managed backup destination");
      const loc = (
        await ctx.db.$client.query(
          "SELECT kind,operations FROM storage_locations WHERE id=$1",
          [policy.backup.storageLocationId],
        )
      ).rows[0];
      if (
        loc?.kind !== "managed" ||
        !loc.operations.write ||
        !loc.operations.delete
      )
        throw new ValidationError(
          "Backup destination requires managed write and delete permissions",
        );
      try {
        await new DatabaseBackups(ctx).destination(true, policy);
      } catch (error) {
        throw new ValidationError(
          error instanceof Error && /^backup_[a-z_]+$/.test(error.message)
            ? error.message
            : "backup_destination_unavailable",
        );
      }
    }
    const client = await ctx.db.$client.connect();
    let saved: unknown;
    try {
      await client.query("BEGIN");
      const previous = maintenancePolicySchema.parse(
        (
          await client.query(
            "SELECT value FROM system_settings WHERE key='maintenance.policy.v1' FOR UPDATE",
          )
        ).rows[0]?.value ?? {},
      );
      const result = await client.query(
        "UPDATE system_settings SET value=$1,updated_at=now() WHERE key='maintenance.policy.v1' AND coalesce((value->>'revision')::int,0)=$2 RETURNING value",
        [{ ...policy, revision: policy.revision + 1 }, policy.revision],
      );
      if (!result.rowCount)
        throw new ConflictError("Maintenance policy changed; reload");
      saved = result.rows[0].value;
      if (
        previous.backup.enabled !== policy.backup.enabled ||
        previous.backup.daily !== policy.backup.daily ||
        previous.backup.cron !== policy.backup.cron
      ) {
        await client.query(
          "UPDATE task_schedules SET enabled=$1,cron=$2,revision=revision+1,next_run=$3 WHERE preset_key='builtin:daily-backup'",
          [
            policy.backup.enabled && policy.backup.daily,
            policy.backup.cron,
            nextOccurrence(
              { trigger: "cron", cron: policy.backup.cron, timezone },
              new Date(),
            ),
          ],
        );
        await client.query(
          "UPDATE task_schedules SET enabled=$1,revision=revision+1 WHERE preset_key='builtin:weekly-backup-verification'",
          [policy.backup.enabled && policy.backup.daily],
        );
      }
      await installMaintenanceSchedules(ctx, client);
      await client.query("COMMIT");
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
    await ctx.audit.log(
      user.id,
      "maintenance.policy.updated",
      {},
      undefined,
      "tasks",
    );
    return { data: saved };
  });
  app.get("/api/v1/task-platform/maintenance/backups", async (request) => {
    read(request);
    const q = taskPageSchema.parse(request.query);
    const result = await ctx.db.$client.query(
      "SELECT id,run_id,storage_id,state,size,created_at,verified_at,verification_run_id,reason FROM database_backups WHERE ($1::uuid IS NULL OR (created_at,id)<(SELECT created_at,id FROM database_backups WHERE id=$1)) ORDER BY created_at DESC,id DESC LIMIT $2",
      [q.cursor ?? null, q.limit + 1],
    );
    return {
      data: result.rows.slice(0, q.limit),
      nextCursor:
        result.rows.length > q.limit ? result.rows[q.limit - 1].id : null,
    };
  });
  for (const suffix of ["", "/export"])
    app.get(
      `/api/v1/task-platform/maintenance/reports/:id${suffix}`,
      async (request, reply) => {
        read(request);
        const { id } = z.object({ id: z.uuid() }).parse(request.params);
        const data = await reports.read(id, request.query);
        if (suffix)
          reply.header(
            "Content-Disposition",
            "attachment; filename=maintenance-report.json",
          );
        return reply
          .header("Cache-Control", "private, no-store")
          .send({ data });
      },
    );
}
