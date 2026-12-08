import type { FastifyInstance } from "fastify";
import type { AppContext } from "../context.js";
import { z } from "zod";
import { requireAuth } from "./auth-hooks.js";
import { PERMISSIONS } from "../../shared/permissions.js";
import { NotFoundError } from "../../shared/errors.js";
import { PluginAdministration } from "../modules/ingest/plugin-administration.js";

export function registerPluginAdministrationRoutes(
  app: FastifyInstance,
  ctx: AppContext,
) {
  const service = new PluginAdministration(
    ctx.db,
    ctx.ingest.capabilities,
    ctx.jobs.execution.registry,
    ctx.metadata,
  );
  function authorize(
    request: Parameters<typeof requireAuth>[0],
    write = false,
  ) {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.INTEGRATIONS_READ);
    if (write) {
      ctx.authz.require(user, PERMISSIONS.INTEGRATIONS_WRITE);
      ctx.authz.require(user, PERMISSIONS.SYSTEM_SETTINGS_WRITE);
    }
    return user;
  }
  app.get("/api/v1/admin/plugins", async (request) => {
    authorize(request);
    return { data: await service.inventory() };
  });
  app.get("/api/v1/admin/plugins/:id/impact", async (request) => {
    authorize(request);
    const { id } = z.object({ id: z.string().max(120) }).parse(request.params);
    return { data: await service.impact(id) };
  });
  app.put("/api/v1/admin/plugins/:id", async (request) => {
    const user = authorize(request, true),
      { id } = z.object({ id: z.string().max(120) }).parse(request.params),
      input = z
        .object({ enabled: z.boolean(), token: z.string().length(64) })
        .strict()
        .parse(request.body);
    const data = await service.setEnabled(id, input.enabled, input.token);
    await ctx.audit.log(
      user.id,
      "capability.availability.updated",
      { capabilityId: id, enabled: input.enabled },
      undefined,
      "plugins",
      id,
    );
    return { data };
  });
  app.get("/api/v1/admin/integration-catalog", async (request) => {
    authorize(request);
    const providers = await ctx.externalPosting.listProviders();
    return {
      data: providers.map((p) => ({
        key: p.key,
        label: p.label,
        enabled: p.enabled,
        scope: "publish_own_review",
        settingsPath: "/admin/ratings",
        personalPath: "/settings/connections",
        lastSuccess: null,
        failures: null,
      })),
    };
  });
  app.put("/api/v1/admin/integration-catalog/:key", async (request) => {
    const user = authorize(request, true),
      { key } = z.object({ key: z.string().max(100) }).parse(request.params),
      { enabled } = z
        .object({ enabled: z.boolean() })
        .strict()
        .parse(request.body);
    const providers = await ctx.externalPosting.listProviders();
    if (!providers.some((p) => p.key === key))
      throw new NotFoundError("Integration not implemented");
    const settings = await ctx.ratingsConfig.getSettings();
    const configured = settings.externalPosting.providers.filter(
      (p) => p.key !== key,
    );
    await ctx.ratingsConfig.patchSettings({
      externalPosting: {
        providers: [
          ...configured,
          { key, enabled, label: providers.find((p) => p.key === key)!.label },
        ],
      },
    });
    await ctx.audit.log(user.id, "integration.availability.updated", {
      key,
      enabled,
    });
    return { data: { key, enabled } };
  });
  app.get("/api/v1/account/connections", async (request) => {
    const user = requireAuth(request);
    return { data: await ctx.externalPosting.listProviders(user.id) };
  });
}
