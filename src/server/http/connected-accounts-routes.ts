import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { AppContext } from "../context.js";
import { requireAuth } from "./auth-hooks.js";
import { PERMISSIONS } from "../../shared/permissions.js";
import {
  connectPersonalAccountSchema,
  instanceIntegrationAvailabilitySchema,
  PERSONAL_INTEGRATION_PROVIDERS,
  updatePersonalAccountPrefsSchema,
} from "../../shared/connected-accounts.js";
import {
  exportLetterboxdCsv,
  importLetterboxdCsv,
} from "../modules/video/letterboxd.js";
import { syncTraktPersonalAccount } from "../modules/connected-accounts/trakt.js";

const providerKeyParam = z.object({
  providerKey: z.enum(PERSONAL_INTEGRATION_PROVIDERS),
});

export function registerConnectedAccountsRoutes(
  app: FastifyInstance,
  ctx: AppContext,
) {
  // --- User-Scoped Personal Connected Accounts (NEVER accessible across users or to admins) ---

  app.get("/api/v1/account/connected-accounts", async (request) => {
    const user = requireAuth(request);
    const [connections, enabledProviders] = await Promise.all([
      ctx.connectedAccounts.listForUser(user.id),
      ctx.connectedAccounts.getInstanceEnabledProviders(),
    ]);
    return { data: { connections, enabledProviders } };
  });

  app.post("/api/v1/account/connected-accounts", async (request, reply) => {
    const user = requireAuth(request);
    const body = connectPersonalAccountSchema.parse(request.body);
    const data = await ctx.connectedAccounts.connectAccount(user.id, body);
    return reply.status(201).send({ data });
  });

  app.patch(
    "/api/v1/account/connected-accounts/:providerKey",
    async (request) => {
      const user = requireAuth(request);
      const { providerKey } = providerKeyParam.parse(request.params);
      const body = updatePersonalAccountPrefsSchema.parse(request.body);
      const data = await ctx.connectedAccounts.updatePreferences(
        user.id,
        providerKey,
        body,
      );
      return { data };
    },
  );

  app.delete(
    "/api/v1/account/connected-accounts/:providerKey",
    async (request, reply) => {
      const user = requireAuth(request);
      const { providerKey } = providerKeyParam.parse(request.params);
      await ctx.connectedAccounts.disconnectAccount(user.id, providerKey);
      return reply.status(204).send();
    },
  );

  app.post(
    "/api/v1/account/connected-accounts/trakt/sync",
    async (request) => {
      const user = requireAuth(request);
      const data = await syncTraktPersonalAccount({
        db: ctx.db,
        connectedAccounts: ctx.connectedAccounts,
        movies: ctx.movies,
        userState: ctx.userState,
        videoDomain: ctx.videoDomain,
        userId: user.id,
      });
      return { data };
    },
  );

  // --- Admin Instance-Level Availability Controls (never exposes any user tokens) ---

  app.get("/api/v1/admin/integrations/availability", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.SYSTEM_SETTINGS_READ);
    const enabledProviders =
      await ctx.connectedAccounts.getInstanceEnabledProviders();
    return { data: { enabledProviders } };
  });

  app.put("/api/v1/admin/integrations/availability", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.SYSTEM_SETTINGS_WRITE);
    const body = instanceIntegrationAvailabilitySchema.parse(request.body);
    const enabledProviders =
      await ctx.connectedAccounts.setInstanceEnabledProviders(
        body.enabledProviders,
      );
    return { data: { enabledProviders } };
  });

  // --- Letterboxd CSV Portability (Offline Import & Export) ---

  app.post("/api/v1/movies/import/letterboxd", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.MOVIES_WRITE);
    const body = z
      .object({
        kind: z.enum(["diary", "watched", "watchlist", "ratings"]),
        csv: z.string().min(1).max(10 * 1024 * 1024),
      })
      .parse(request.body);
    const data = await importLetterboxdCsv({
      db: ctx.db,
      movies: ctx.movies,
      userState: ctx.userState,
      videoDomain: ctx.videoDomain,
      userId: user.id,
      kind: body.kind,
      csv: body.csv,
    });
    return { data };
  });

  app.get("/api/v1/movies/export/letterboxd", async (request, reply) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.MOVIES_READ);
    const { kind } = z
      .object({
        kind: z.enum(["diary", "watchlist", "ratings"]).default("diary"),
      })
      .parse(request.query);
    const csv = await exportLetterboxdCsv({
      db: ctx.db,
      videoDomain: ctx.videoDomain,
      userId: user.id,
      kind,
    });
    return reply
      .header("content-type", "text/csv; charset=utf-8")
      .header(
        "content-disposition",
        `attachment; filename="feylore-letterboxd-${kind}.csv"`,
      )
      .send(csv);
  });
}
