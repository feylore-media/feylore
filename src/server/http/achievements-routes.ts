import { z } from "zod";
import type { FastifyInstance } from "fastify";
import type { AppContext } from "../context.js";
import { requireAuth } from "./auth-hooks.js";
import { ModuleDisabledError, NotFoundError } from "../../shared/errors.js";
import {
  ACHIEVEMENT_LIST_LIMIT_MAX,
  achievementListQuerySchema,
} from "../../shared/achievements.js";

const recentQuerySchema = z.object({
  limit: z.coerce
    .number()
    .int()
    .min(1)
    .max(ACHIEVEMENT_LIST_LIMIT_MAX)
    .default(10),
});

async function requireAchievementsEnabled(ctx: AppContext) {
  if (!(await ctx.achievements.isEnabled())) {
    throw new ModuleDisabledError("achievements", "Achievements are disabled");
  }
}

export async function registerAchievementsRoutes(
  app: FastifyInstance,
  ctx: AppContext,
) {
  // ---- Own achievements ----
  app.get("/api/v1/achievements/me", async (request) => {
    const user = requireAuth(request);
    await requireAchievementsEnabled(ctx);
    const query = achievementListQuerySchema.parse(request.query);
    return {
      data: await ctx.achievements.listUserGrants({
        viewer: user,
        ownerId: user.id,
        viewerMaySeeProfile: true,
        limit: query.limit,
        offset: query.offset,
      }),
    };
  });

  app.get("/api/v1/achievements/me/recent", async (request) => {
    const user = requireAuth(request);
    await requireAchievementsEnabled(ctx);
    const query = recentQuerySchema.parse(request.query);
    return {
      data: await ctx.achievements.recentUserGrants({
        viewer: user,
        ownerId: user.id,
        viewerMaySeeProfile: true,
        limit: query.limit,
      }),
    };
  });

  app.get("/api/v1/achievements/me/count", async (request) => {
    const user = requireAuth(request);
    await requireAchievementsEnabled(ctx);
    return {
      data: {
        count: await ctx.achievements.countUserGrants({
          viewer: user,
          ownerId: user.id,
          viewerMaySeeProfile: true,
        }),
      },
    };
  });

  app.get("/api/v1/achievements/me/collections", async (request) => {
    const user = requireAuth(request);
    await requireAchievementsEnabled(ctx);
    return {
      data: await ctx.achievements.listCollectionsProgress({
        viewer: user,
        ownerId: user.id,
        viewerMaySeeProfile: true,
      }),
    };
  });

  app.get("/api/v1/achievements/me/showcase", async (request) => {
    const user = requireAuth(request);
    await requireAchievementsEnabled(ctx);
    return {
      data: await ctx.achievements.listShowcase({
        viewer: user,
        ownerId: user.id,
        viewerMaySeeProfile: true,
      }),
    };
  });

  app.patch(
    "/api/v1/achievements/me/grants/:grantId/visibility",
    async (request) => {
      const user = requireAuth(request);
      await requireAchievementsEnabled(ctx);
      const { grantId } = z
        .object({ grantId: z.string().uuid() })
        .parse(request.params);
      const { hidden } = z.object({ hidden: z.boolean() }).parse(request.body);
      return {
        data: await ctx.achievements.setGrantHidden(user.id, grantId, hidden),
      };
    },
  );

  app.patch(
    "/api/v1/achievements/me/grants/:grantId/showcase",
    async (request) => {
      const user = requireAuth(request);
      await requireAchievementsEnabled(ctx);
      const { grantId } = z
        .object({ grantId: z.string().uuid() })
        .parse(request.params);
      const body = z
        .object({
          showcased: z.boolean(),
          showcaseOrder: z.number().int().min(0).max(50).nullable().optional(),
        })
        .parse(request.body);
      return {
        data: await ctx.achievements.setGrantShowcase(
          user.id,
          grantId,
          body.showcased,
          body.showcaseOrder ?? null,
        ),
      };
    },
  );

  app.get(
    "/api/v1/achievements/me/definitions/:definitionId",
    async (request) => {
      const user = requireAuth(request);
      await requireAchievementsEnabled(ctx);
      const { definitionId } = z
        .object({ definitionId: z.string().uuid() })
        .parse(request.params);
      const grant = await ctx.achievements.getUserGrantForDefinition({
        viewer: user,
        ownerId: user.id,
        definitionId,
        viewerMaySeeProfile: true,
      });
      if (!grant) throw new NotFoundError("Achievement not found");
      return { data: grant };
    },
  );

  // ---- Someone's achievements (profile surface) ----
  async function resolveProfileTarget(userId: string, viewerId: string) {
    const target = await ctx.profiles.findById(userId);
    if (!target) throw new NotFoundError("Profile not found");
    const canView = await ctx.profiles.canViewProfileAsync(target, viewerId);
    if (!canView) throw new NotFoundError("Profile not found");
    return target;
  }

  app.get("/api/v1/users/:userId/achievements", async (request) => {
    const viewer = requireAuth(request);
    await requireAchievementsEnabled(ctx);
    const { userId } = z
      .object({ userId: z.string().uuid() })
      .parse(request.params);
    const query = achievementListQuerySchema.parse(request.query);
    const target = await resolveProfileTarget(userId, viewer.id);
    const viewerMaySeeProfile =
      viewer.id === target.id ||
      (await ctx.profiles.canViewProfileAsync(target, viewer.id));
    return {
      data: await ctx.achievements.listUserGrants({
        viewer,
        ownerId: target.id,
        viewerMaySeeProfile,
        limit: query.limit,
        offset: query.offset,
      }),
    };
  });

  app.get("/api/v1/users/:userId/achievements/recent", async (request) => {
    const viewer = requireAuth(request);
    await requireAchievementsEnabled(ctx);
    const { userId } = z
      .object({ userId: z.string().uuid() })
      .parse(request.params);
    const query = recentQuerySchema.parse(request.query);
    const target = await resolveProfileTarget(userId, viewer.id);
    return {
      data: await ctx.achievements.recentUserGrants({
        viewer,
        ownerId: target.id,
        viewerMaySeeProfile: true,
        limit: query.limit,
      }),
    };
  });

  app.get("/api/v1/users/:userId/achievements/count", async (request) => {
    const viewer = requireAuth(request);
    await requireAchievementsEnabled(ctx);
    const { userId } = z
      .object({ userId: z.string().uuid() })
      .parse(request.params);
    const target = await resolveProfileTarget(userId, viewer.id);
    return {
      data: {
        count: await ctx.achievements.countUserGrants({
          viewer,
          ownerId: target.id,
          viewerMaySeeProfile: true,
        }),
      },
    };
  });

  app.get(
    "/api/v1/users/:userId/achievements/definitions/:definitionId",
    async (request) => {
      const viewer = requireAuth(request);
      await requireAchievementsEnabled(ctx);
      const { userId, definitionId } = z
        .object({
          userId: z.string().uuid(),
          definitionId: z.string().uuid(),
        })
        .parse(request.params);
      const target = await resolveProfileTarget(userId, viewer.id);
      const grant = await ctx.achievements.getUserGrantForDefinition({
        viewer,
        ownerId: target.id,
        definitionId,
        viewerMaySeeProfile: true,
      });
      if (!grant) throw new NotFoundError("Achievement not found");
      return { data: grant };
    },
  );
}
