import { z } from "zod";
import type { FastifyInstance } from "fastify";
import type { AppContext } from "../context.js";
import { requireAuth } from "./auth-hooks.js";
import { PERMISSIONS } from "../../shared/permissions.js";
import { ForbiddenError } from "../../shared/errors.js";
import {
  ingestionReportQuery,
  ingestionReportCsv,
} from "../../shared/ingestion-reporting.js";
import {
  IngestionReportingService,
  reportReason,
} from "../modules/ingest/reporting.js";

export function registerIngestionReportRoutes(
  app: FastifyInstance,
  ctx: AppContext,
) {
  const reports = new IngestionReportingService(ctx.db);
  const isSystemAdministrator = (user: ReturnType<typeof requireAuth>) =>
    user.roleNames.includes("admin");
  const safeDiagnosticText = (value: unknown): string | null => {
    if (typeof value !== "string" || !value) return null;
    return value
      .slice(0, 4000)
      .replace(/(authorization\s*[:=]\s*bearer\s+)[^\s,;]+/gi, "$1[redacted]")
      .replace(
        /((?:token|password|secret|api[_-]?key)\s*[:=]\s*)[^\s,;]+/gi,
        "$1[redacted]",
      );
  };
  app.get("/api/v1/ingest/activity", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.INGEST_READ);
    const query = z
      .object({
        status: z
          .enum(["all", "processing", "available", "issues"])
          .default("all"),
        cursor: z.uuid().optional(),
        limit: z.coerce.number().int().min(1).max(100).default(50),
      })
      .parse(request.query);
    const admin = isSystemAdministrator(user);
    return {
      data: await reports.activity(user.id, {
        systemWide: true,
        actorUserId: user.id,
        canManageOthers: admin,
        includeSubmitter: admin,
        status: query.status,
        cursor: query.cursor,
        limit: query.limit,
        canRetry: user.permissions.has(PERMISSIONS.INGEST_RETRY),
        canCancel: user.permissions.has(PERMISSIONS.INGEST_RETRY),
        canResolveIdentity:
          user.permissions.has(PERMISSIONS.INGEST_RETRY) &&
          user.permissions.has(PERMISSIONS.INGEST_WRITE),
      }),
    };
  });
  app.get("/api/v1/ingest/items/:id/destinations", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.SYSTEM_SETTINGS_READ);
    ctx.authz.require(user, PERMISSIONS.INGEST_READ);
    const { id } = z.object({ id: z.uuid() }).parse(request.params);
    await reports.requireItem(id, user.id, isSystemAdministrator(user));
    const rows = await ctx.db.$client.query(
      `SELECT s.id,s.name FROM ingest_items i JOIN libraries l ON l.id=i.target_library_id
      JOIN storage_locations s ON (s.id=l.storage_location_id OR s.id::text=l.organization_policy->>'derivativeStorageLocationId'
        OR EXISTS(SELECT 1 FROM library_storage_locations a WHERE a.library_id=l.id AND a.storage_location_id=s.id))
      WHERE i.id=$1 AND s.kind='managed' AND s.operations->>'write'='true' ORDER BY s.name,s.id LIMIT 100`,
      [id],
    );
    return { data: rows.rows };
  });
  app.get("/api/v1/ingest/items/:id/attempts", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.INGEST_READ);
    const { id } = z.object({ id: z.uuid() }).parse(request.params);
    await reports.requireItem(id, user.id, true);
    const { cursor, limit } = ingestionReportQuery.parse(request.query);
    const rows = await ctx.db.$client.query(
      `SELECT id,stage,outcome,reason,run_id AS "runId",execution_id AS "executionId",started_at AS "startedAt",finished_at AS "finishedAt",
      extract(epoch FROM (finished_at-started_at))*1000 AS "durationMs" FROM ingestion_stage_attempts
      WHERE item_id=$1 AND ($2::uuid IS NULL OR (started_at,id)<(SELECT started_at,id FROM ingestion_stage_attempts WHERE id=$2 AND item_id=$1)) ORDER BY started_at DESC,id DESC LIMIT $3`,
      [id, cursor ?? null, limit + 1],
    );
    return {
      data: rows.rows
        .slice(0, limit)
        .map((r) => ({ ...r, reason: reportReason(r.reason) })),
      page: {
        nextCursor: rows.rows.length > limit ? rows.rows[limit - 1].id : null,
      },
    };
  });
  app.get("/api/v1/ingest/reports", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.INGEST_READ);
    const query = ingestionReportQuery.parse(request.query);
    return { data: await reports.batches(user.id, query.cursor, query.limit) };
  });
  app.get("/api/v1/ingest/reports/:id", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.INGEST_READ);
    const { id } = z.object({ id: z.uuid() }).parse(request.params);
    return {
      data: await reports.batch(
        id,
        user.id,
        ingestionReportQuery.parse(request.query),
      ),
    };
  });
  app.get("/api/v1/ingest/reports/:id/export", async (request, reply) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.INGEST_READ);
    const { id } = z.object({ id: z.uuid() }).parse(request.params);
    const query = ingestionReportQuery
      .extend({ format: z.enum(["json", "csv"]).default("json") })
      .parse(request.query);
    const report = await reports.batch(id, user.id, query);
    if (report.nextCursor) reply.header("X-Next-Cursor", report.nextCursor);
    reply.header("Cache-Control", "private, no-store");
    reply.header(
      "Content-Disposition",
      `attachment; filename="ingestion-${id}.${query.format}"`,
    );
    return query.format === "csv"
      ? reply
          .type("text/csv; charset=utf-8")
          .send(ingestionReportCsv(report.items))
      : reply.send(report);
  });
  app.get("/api/v1/ingest/items/:id/report", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.INGEST_READ);
    const { id } = z.object({ id: z.uuid() }).parse(request.params);
    const admin = isSystemAdministrator(user);
    await reports.requireItem(id, user.id, true);
    return {
      data: (
        await reports.items(null, {
          itemId: id,
          systemWide: true,
          actorUserId: user.id,
          canManageOthers: admin,
          canRetry: user.permissions.has(PERMISSIONS.INGEST_RETRY),
          canCancel: user.permissions.has(PERMISSIONS.INGEST_RETRY),
          canResolveIdentity:
            user.permissions.has(PERMISSIONS.INGEST_RETRY) &&
            user.permissions.has(PERMISSIONS.INGEST_WRITE),
        })
      ).items[0],
    };
  });
  app.get("/api/v1/ingest/items/:id/diagnostics", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.INGEST_READ);
    if (!isSystemAdministrator(user)) throw new ForbiddenError();
    const { id } = z.object({ id: z.uuid() }).parse(request.params);
    await reports.requireItem(id, user.id, true);
    const item = await ctx.db.$client.query(
      `SELECT i.source_path AS "sourcePath",src.root_path AS "sourceStoragePath",
        tr.destination_path AS "destinationPath"
       FROM ingest_items i
       LEFT JOIN storage_locations src ON src.id=i.source_storage_location_id
       LEFT JOIN ingestion_transfer_intents tr ON tr.item_id=i.id
       WHERE i.id=$1`,
      [id],
    );
    const jobs = await ctx.db.$client.query(
      `SELECT id,type,status,error,log_excerpt AS "logExcerpt" FROM job_runs
       WHERE correlation_id=$1 ORDER BY created_at DESC,id DESC LIMIT 20`,
      [id],
    );
    return {
      data: {
        ...item.rows[0],
        jobs: jobs.rows.map((job) => ({
          ...job,
          error: safeDiagnosticText(job.error),
          logExcerpt: safeDiagnosticText(job.logExcerpt),
        })),
      },
    };
  });
  app.post("/api/v1/ingest/exceptions/acknowledge", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.INGEST_RETRY);
    const { ids, action } = z
      .object({
        ids: z.array(z.uuid()).min(1).max(100),
        action: z.enum(["dismiss", "accept_partial"]),
      })
      .strict()
      .parse(request.body);
    // Authorize every subject before any mutation; each result remains independently reviewable.
    for (const id of ids) await reports.requireItem(id, user.id);
    const results = [];
    for (const id of ids) {
      try {
        await reports.acknowledge(id, user.id, action);
        results.push({ id, applied: true });
      } catch (error) {
        if ((error as { statusCode?: number }).statusCode !== 409) throw error;
        results.push({ id, applied: false });
      }
    }
    return { data: results };
  });
}
