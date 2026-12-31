import type { FastifyInstance } from "fastify";
import type { AppContext } from "../context.js";
import { z } from "zod";
import { requireAuth } from "./auth-hooks.js";
import { PERMISSIONS } from "../../shared/permissions.js";
import { NotFoundError } from "../../shared/errors.js";

export function registerPluginAdministrationRoutes(
  app: FastifyInstance,
  ctx: AppContext,
) {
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
    const providers = ctx.metadataRegistry.listDescriptors().map((d) => ({
      id: d.id,
      pluginId: d.id,
      name: d.name,
      category: "metadata",
      modules: d.mediaModules,
      available: d.implemented !== false,
      enabled: true,
    }));
    const processors = [
      {
        id: "feylore.convert.foliate",
        pluginId: "feylore.foliate",
        name: "Foliate & Storyteller EPUB Conversion",
        category: "conversion",
        modules: ["books", "ttrpg"],
        available: true,
        enabled: true,
      },
      {
        id: "feylore.validate.epubcheck-standalone",
        pluginId: "feylore.epubcheck-standalone",
        name: "EPUBCheck Standalone Validator",
        category: "validation",
        modules: ["books", "ttrpg"],
        available: ctx.conversion.isEpubcheckAvailable(),
        enabled: true,
      },
      {
        id: "feylore.storyteller.ctc",
        pluginId: "feylore.storyteller",
        name: "Storyteller CTC Alignment",
        category: "alignment",
        modules: ["books", "audiobooks"],
        available: ctx.alignment.getStatus().installed,
        enabled: true,
      },
    ];
    return { data: [...providers, ...processors] };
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
    const user = authorize(request, true);
    const { key } = z
      .object({ key: z.string().max(100) })
      .parse(request.params);
    const { enabled } = z
      .object({ enabled: z.boolean() })
      .strict()
      .parse(request.body);
    const providers = await ctx.externalPosting.listProviders();
    if (!providers.some((p) => p.key === key)) {
      throw new NotFoundError("Integration not implemented");
    }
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
    const providers = await ctx.externalPosting.listProviders(user.id);
    return {
      data: providers.map((p) => ({
        key: p.key,
        label: p.label,
        enabled: p.enabled,
        userAuthorized: p.userAuthorized,
      })),
    };
  });
}
