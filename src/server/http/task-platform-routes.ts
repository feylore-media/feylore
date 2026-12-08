import { registerMaintenanceRoutes } from "./maintenance-routes.js";
import { observeOperations } from "../modules/jobs/monitoring.js";
import { operationalRetentionSchema } from "../../shared/operations-monitoring.js";
import { z } from "zod";
import type { FastifyInstance } from "fastify";
import type { AppContext } from "../context.js";
import { requireAuth } from "./auth-hooks.js";
import { PERMISSIONS } from "../../shared/permissions.js";
import {
  taskPageSchema,
  taskScheduleSchema,
  taskTimezoneSchema,
} from "../../shared/task-platform.js";
import { TaskOperations } from "../modules/jobs/operations.js";
import {
  nextOccurrence,
  validateSchedule,
} from "../modules/jobs/scheduling.js";
import { ValidationError, NotFoundError } from "../../shared/errors.js";

export function registerTaskPlatformRoutes(
  app: FastifyInstance,
  ctx: AppContext,
) {
  registerMaintenanceRoutes(app, ctx);
  const operations = new TaskOperations(ctx.db, ctx.jobs);
  const logs = ctx.jobs.execution.logs;
  let observation: ReturnType<typeof observeOperations> | undefined,
    observedAt = 0;
  app.get("/api/v1/task-platform/observations", async (request, reply) => {
    read(request);
    reply.header("Cache-Control", "private, no-store");
    if (!observation || Date.now() - observedAt >= 30000) {
      observedAt = Date.now();
      observation = observeOperations(
        ctx.db.$client,
        ctx.jobs.execution.registry.list().map((d) => d.queue),
      );
    }
    return { data: await observation };
  });
  app.get("/api/v1/task-platform/operational-logs", async (request) => {
    read(request);
    return logs.page(request.query);
  });
  app.get(
    "/api/v1/task-platform/operational-logs/export",
    async (request, reply) => {
      read(request);
      const page = await logs.page(request.query);
      if (page.nextCursor) reply.header("X-Next-Cursor", page.nextCursor);
      return reply
        .header("Cache-Control", "private, no-store")
        .header(
          "Content-Disposition",
          'attachment; filename="operational-diagnostics.json"',
        )
        .send(page);
    },
  );
  app.get(
    "/api/v1/task-platform/operational-logs/retention",
    async (request) => {
      read(request);
      return { data: await logs.policy() };
    },
  );
  app.put(
    "/api/v1/task-platform/operational-logs/retention",
    async (request) => {
      const user = write(request),
        input = operationalRetentionSchema.parse(request.body);
      const client = await ctx.db.$client.connect();
      try {
        await client.query("BEGIN");
        await client.query("SELECT pg_advisory_xact_lock(1178949975)");
        await client.query(
          "INSERT INTO system_settings(key,value) VALUES('operations.logs.retention.v1',$1) ON CONFLICT(key) DO UPDATE SET value=excluded.value,updated_at=now()",
          [input],
        );
        await logs.retain(client, input);
        await client.query("COMMIT");
      } catch (error) {
        await client.query("ROLLBACK");
        throw error;
      } finally {
        client.release();
      }
      await audit(user.id, "operations.retention.updated");
      return { data: input };
    },
  );
  const param = z.object({ id: z.uuid() });
  function read(request: Parameters<typeof requireAuth>[0]) {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.JOBS_READ);
    return user;
  }
  function write(request: Parameters<typeof requireAuth>[0]) {
    const user = read(request);
    ctx.authz.require(user, PERMISSIONS.SYSTEM_SETTINGS_WRITE);
    ctx.authz.require(user, PERMISSIONS.JOBS_ENQUEUE);
    return user;
  }
  async function audit(userId: string, action: string, id?: string) {
    await ctx.audit.log(userId, action, {}, undefined, "tasks", id);
  }
  app.get("/api/v1/task-platform/definitions", async (request) => {
    read(request);
    return { data: await operations.definitions() };
  });
  app.post(
    "/api/v1/task-platform/definitions/:task/run",
    async (request, reply) => {
      const user = write(request);
      const { task } = z.object({ task: z.string() }).parse(request.params);
      const def = ctx.jobs.execution.registry.find(task);
      if (!def?.manualPermission || !def.triggers?.includes("manual"))
        throw new ValidationError("Task is not manually available");
      ctx.authz.require(user, def.manualPermission);
      const input = z
        .object({
          payload: z.record(z.string(), z.unknown()).default({}),
          configuration: z.record(z.string(), z.unknown()).default({}),
        })
        .strict()
        .parse(request.body);
      const id = await ctx.jobs.enqueue(task, input.payload, {
        actorUserId: user.id,
        trigger: "manual",
        configuration: input.configuration,
      });
      await audit(user.id, "task.run", id);
      reply.status(202);
      return { data: { id } };
    },
  );
  app.get("/api/v1/task-platform/settings", async (request) => {
    read(request);
    return { data: await operations.settings() };
  });
  app.put("/api/v1/task-platform/settings", async (request) => {
    const user = write(request);
    const data = await operations.saveSettings(request.body);
    await audit(user.id, "tasks.settings");
    return { data };
  });
  app.get("/api/v1/task-platform/schedules", async (request) => {
    read(request);
    return await operations.schedules(request.query);
  });
  app.post("/api/v1/task-platform/schedules/preview", async (request) => {
    read(request);
    const input = validateSchedule(ctx.jobs.execution.registry, request.body);
    const dates = [];
    let at = new Date();
    for (let i = 0; i < 5; i++) {
      at = nextOccurrence(input, at);
      dates.push(at.toISOString());
    }
    return { data: dates };
  });
  app.post("/api/v1/task-platform/schedules", async (request, reply) => {
    const user = write(request),
      input = taskScheduleSchema.parse(request.body),
      def = ctx.jobs.execution.registry.find(input.task);
    if (def?.manualPermission) ctx.authz.require(user, def.manualPermission);
    const data = await operations.saveSchedule(input, user.id);
    await audit(user.id, "schedule.created", data.id);
    reply.status(201);
    return { data };
  });
  app.put("/api/v1/task-platform/schedules/:id", async (request) => {
    const user = write(request),
      { id } = param.parse(request.params),
      input = taskScheduleSchema.parse(request.body),
      def = ctx.jobs.execution.registry.find(input.task);
    if (def?.manualPermission) ctx.authz.require(user, def.manualPermission);
    const data = await operations.saveSchedule(input, user.id, id);
    await audit(user.id, "schedule.updated", id);
    return { data };
  });
  app.post(
    "/api/v1/task-platform/schedules/:id/run",
    async (request, reply) => {
      const user = write(request),
        { id } = param.parse(request.params),
        row = (
          await ctx.db.$client.query(
            "SELECT task FROM task_schedules WHERE id=$1",
            [id],
          )
        ).rows[0];
      if (!row) throw new NotFoundError("Schedule not found");
      const def = ctx.jobs.execution.registry.get(row.task);
      if (!def.manualPermission)
        throw new ValidationError("Schedule is unavailable");
      ctx.authz.require(user, def.manualPermission);
      const run = await operations.runSchedule(id, user.id);
      await audit(user.id, "schedule.run", id);
      reply.status(202);
      return { data: { id: run } };
    },
  );
  app.get("/api/v1/task-platform/history", async (request) => {
    read(request);
    return await operations.history(request.query);
  });
  app.get("/api/v1/task-platform/logs", async (request) => {
    read(request);
    return await operations.attempts(request.query);
  });
  app.get("/api/v1/task-platform/export", async (request, reply) => {
    read(request);
    const query = taskPageSchema.parse(request.query);
    const data = await operations.attempts(query);
    if (data.nextCursor) reply.header("X-Next-Cursor", data.nextCursor);
    return reply
      .header("Cache-Control", "private, no-store")
      .header(
        "Content-Disposition",
        "attachment; filename=task-diagnostics.json",
      )
      .send(data);
  });
  app.post("/api/v1/task-platform/executions/:id/control", async (request) => {
    const user = write(request);
    ctx.authz.require(user, PERMISSIONS.JOBS_CANCEL);
    const { id } = param.parse(request.params),
      { action } = z
        .object({ action: z.enum(["pause", "resume", "stop", "cancel"]) })
        .strict()
        .parse(request.body);
    const data = await operations.control(id, action);
    await audit(user.id, "task." + action, id);
    return { data };
  });
  app.get("/api/v1/task-platform/workers", async (request) => {
    read(request);
    const data = await ctx.db.$client.query(
      "SELECT id,heartbeat_at,draining,handlers,heartbeat_at<now()-interval '30 seconds' stale FROM task_workers ORDER BY heartbeat_at DESC LIMIT 100",
    );
    return { data: data.rows };
  });
  app.get("/api/v1/task-platform/preset", async (request) => {
    read(request);
    const { timezone, hour } = z
      .object({
        timezone: taskTimezoneSchema.optional(),
        hour: z.coerce.number().int().min(0).max(23).default(3),
      })
      .parse(request.query);
    return { data: await operations.preset(timezone, hour) };
  });
  app.post("/api/v1/task-platform/preset/apply", async (request) => {
    const user = write(request);
    const data = await operations.applyPreset(request.body, user.id);
    await audit(user.id, "schedules.preset.applied");
    return { data };
  });
  app.put("/api/v1/task-platform/preset", async (request) => {
    const user = write(request);
    const data = await operations.savePreset(request.body);
    await audit(user.id, "schedules.preset.updated");
    return { data };
  });
}
