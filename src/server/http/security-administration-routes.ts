import type { FastifyInstance } from "fastify";
import type { AppContext } from "../context.js";
import { requireAuth } from "./auth-hooks.js";
import { PERMISSIONS, type Permission } from "../../shared/permissions.js";
import { z } from "zod";
import {
  installedApplication,
  UPDATE_TASK,
} from "../modules/settings/application-updates.js";
export function registerSecurityAdministrationRoutes(
  app: FastifyInstance,
  ctx: AppContext,
) {
  app.addHook("onSend", async (request, reply) => {
    if (
      /^\/api\/v1\/(audit|users|roles|permissions|admin\/system\/updates)(?:\/|$)/.test(
        request.routeOptions.url ?? "",
      )
    )
      reply.header("Cache-Control", "private, no-store");
  });
  app.get("/api/v1/users/role-options", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.USERS_ROLES_ASSIGN);
    const roles = await ctx.roleAdmin.listRolesWithPermissions();
    return {
      data: roles
        .filter((role) =>
          role.permissions.every((p) => user.permissions.has(p as Permission)),
        )
        .map(({ name, description }) => ({ name, description })),
    };
  });
  app.get("/api/v1/users/:id/impact", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.USERS_READ);
    const { id } = z.object({ id: z.uuid() }).parse(request.params);
    return { data: await ctx.userAdmin.impact(id) };
  });
  app.post("/api/v1/roles", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.ROLES_WRITE);
    return { data: await ctx.roleAdmin.create(request.body, user.id) };
  });
  app.get("/api/v1/roles/:name/impact", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.ROLES_READ);
    const { name } = z
      .object({ name: z.string().max(64) })
      .parse(request.params);
    return { data: await ctx.roleAdmin.impact(name) };
  });
  app.delete("/api/v1/roles/:name", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.ROLES_WRITE);
    const { name } = z
        .object({ name: z.string().max(64) })
        .parse(request.params),
      body = z
        .object({ token: z.string().length(64), confirm: z.literal(true) })
        .strict()
        .parse(request.body);
    await ctx.roleAdmin.remove(name, user.id, body.token);
    return { data: { deleted: true } };
  });
  app.get("/api/v1/audit/export", async (request, reply) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.AUDIT_READ);
    const page = await ctx.audit.page(request.query);
    if (page.nextCursor) reply.header("X-Next-Cursor", String(page.nextCursor));
    return reply
      .header("Cache-Control", "private, no-store")
      .header(
        "Content-Disposition",
        'attachment; filename="security-audit.json"',
      )
      .send(page);
  });
  app.get("/api/v1/admin/system/updates", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.SYSTEM_SETTINGS_READ);
    return {
      data: {
        installed: installedApplication(),
        settings: await ctx.updates.settings(),
        observation: await ctx.updates.observation(),
      },
    };
  });
  app.put("/api/v1/admin/system/updates", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.SYSTEM_SETTINGS_WRITE);
    ctx.authz.require(user, PERMISSIONS.JOBS_ENQUEUE);
    return { data: await ctx.updates.save(request.body, user.id) };
  });
  app.post(
    "/api/v1/admin/system/updates/check",
    { config: { rateLimit: { max: 6, timeWindow: "1 minute" } } },
    async (request, reply) => {
      const user = requireAuth(request);
      ctx.authz.require(user, PERMISSIONS.SYSTEM_SETTINGS_WRITE);
      ctx.authz.require(user, PERMISSIONS.JOBS_ENQUEUE);
      const id = await ctx.jobs.enqueue(
        UPDATE_TASK,
        {},
        { actorUserId: user.id, trigger: "manual" },
      );
      reply.status(202);
      return { data: { id } };
    },
  );
  app.addHook("onResponse", async (request, reply) => {
    const route = request.routeOptions.url;
    if (
      !route ||
      !["POST", "PUT", "PATCH", "DELETE"].includes(request.method) ||
      !/^\/api\/v1\/(admin\/|users(?:\/|$)|roles(?:\/|$)|libraries(?:\/|$)|storage\/|ingest\/(?:roots|control)(?:\/|$)|processing\/|task-platform\/|metadata\/|jobs\/)/.test(
        route,
      )
    )
      return;
    const params = request.params as Record<string, unknown> | undefined;
    const resourceId = [
      params?.id,
      params?.name,
      params?.key,
      params?.task,
    ].find((v) => typeof v === "string" && /^[a-z0-9_.:-]{1,120}$/i.test(v));
    const fields =
      request.body && typeof request.body === "object"
        ? Object.keys(request.body)
            .filter(
              (k) =>
                !/password|secret|token|credential|authorization|cookie/i.test(
                  k,
                ),
            )
            .slice(0, 32)
        : [];
    await ctx.audit
      .log(
        request.user?.id ?? null,
        `admin.request.${request.method.toLowerCase()}`,
        { fields, requestId: request.id, status: reply.statusCode },
        undefined,
        route,
        typeof resourceId === "string" ? resourceId : undefined,
        reply.statusCode < 400
          ? "success"
          : [401, 403].includes(reply.statusCode)
            ? "denied"
            : "failure",
      )
      .catch(() =>
        app.log.warn({ event: "audit.receipt.failed" }, "audit.receipt.failed"),
      );
  });
}
