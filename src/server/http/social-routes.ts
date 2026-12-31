import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { AppContext } from "../context.js";
import { requireAuth } from "./auth-hooks.js";
import {
  SOCIAL_COMMENT_TARGET_TYPES,
  socialSubscriptionUpdateSchema,
} from "../../shared/social.js";
import { PERMISSIONS } from "../../shared/permissions.js";

export function registerSocialRoutes(app: FastifyInstance, ctx: AppContext) {
  app.get("/api/v1/social/relationships/:userId", async (request) => {
    const viewer = requireAuth(request);
    const { userId } = z
      .object({ userId: z.string().uuid() })
      .parse(request.params);
    return {
      data: await ctx.socialRelationships.getRelationship(viewer.id, userId),
    };
  });

  app.post("/api/v1/social/follows/:userId", async (request) => {
    const viewer = requireAuth(request);
    const { userId } = z
      .object({ userId: z.string().uuid() })
      .parse(request.params);
    return {
      data: await ctx.socialRelationships.follow(viewer.id, userId),
    };
  });

  app.delete("/api/v1/social/follows/:userId", async (request) => {
    const viewer = requireAuth(request);
    const { userId } = z
      .object({ userId: z.string().uuid() })
      .parse(request.params);
    return {
      data: await ctx.socialRelationships.unfollow(viewer.id, userId),
    };
  });

  app.get("/api/v1/social/friends", async (request) => {
    const viewer = requireAuth(request);
    const query = z
      .object({
        limit: z.coerce.number().int().min(1).max(100).default(50),
        offset: z.coerce.number().int().min(0).default(0),
        q: z.string().max(100).optional(),
      })
      .parse(request.query ?? {});
    return {
      data: await ctx.socialRelationships.listFriends(viewer.id, query),
    };
  });

  app.get("/api/v1/social/followers", async (request) => {
    const viewer = requireAuth(request);
    const query = z
      .object({
        limit: z.coerce.number().int().min(1).max(100).default(50),
        offset: z.coerce.number().int().min(0).default(0),
        q: z.string().max(100).optional(),
      })
      .parse(request.query ?? {});
    return {
      data: await ctx.socialRelationships.listFollowers(
        viewer.id,
        viewer.id,
        query,
      ),
    };
  });

  app.get("/api/v1/social/following", async (request) => {
    const viewer = requireAuth(request);
    const query = z
      .object({
        limit: z.coerce.number().int().min(1).max(100).default(50),
        offset: z.coerce.number().int().min(0).default(0),
        q: z.string().max(100).optional(),
      })
      .parse(request.query ?? {});
    return {
      data: await ctx.socialRelationships.listFollowing(
        viewer.id,
        viewer.id,
        query,
      ),
    };
  });

  app.get("/api/v1/social/users/:userId/mutuals", async (request) => {
    const viewer = requireAuth(request);
    const { userId } = z
      .object({ userId: z.string().uuid() })
      .parse(request.params);
    const { limit } = z
      .object({
        limit: z.coerce.number().int().min(1).max(50).default(20),
      })
      .parse(request.query ?? {});
    return {
      data: await ctx.socialRelationships.listMutualConnections(
        viewer.id,
        userId,
        limit,
      ),
    };
  });

  app.get("/api/v1/social/mutes", async (request) => {
    const viewer = requireAuth(request);
    return {
      data: await ctx.socialRelationships.listMuted(viewer.id),
    };
  });

  app.post("/api/v1/social/mutes/:userId", async (request) => {
    const viewer = requireAuth(request);
    const { userId } = z
      .object({ userId: z.string().uuid() })
      .parse(request.params);
    await ctx.socialRelationships.muteUser(viewer.id, userId);
    return { data: { ok: true } };
  });

  app.delete("/api/v1/social/mutes/:userId", async (request) => {
    const viewer = requireAuth(request);
    const { userId } = z
      .object({ userId: z.string().uuid() })
      .parse(request.params);
    await ctx.socialRelationships.unmuteUser(viewer.id, userId);
    return { data: { ok: true } };
  });

  app.get("/api/v1/social/subscriptions/:targetUserId", async (request) => {
    const viewer = requireAuth(request);
    const { targetUserId } = z
      .object({ targetUserId: z.string().uuid() })
      .parse(request.params);
    return {
      data: await ctx.socialRelationships.getSubscriptions(
        viewer.id,
        targetUserId,
      ),
    };
  });

  app.put("/api/v1/social/subscriptions/:targetUserId", async (request) => {
    const viewer = requireAuth(request);
    const { targetUserId } = z
      .object({ targetUserId: z.string().uuid() })
      .parse(request.params);
    const body = socialSubscriptionUpdateSchema.parse(request.body);
    return {
      data: await ctx.socialRelationships.updateSubscriptions(
        viewer.id,
        targetUserId,
        body,
      ),
    };
  });

  // ---- Unified Comments & Reactions ----

  app.get("/api/v1/social/comments", async (request) => {
    const viewer = requireAuth(request);
    const query = z
      .object({
        targetType: z.enum(SOCIAL_COMMENT_TARGET_TYPES),
        targetId: z.string().uuid(),
        limit: z.coerce.number().int().min(1).max(100).default(50),
      })
      .parse(request.query ?? {});
    return {
      data: await ctx.socialComments.listComments(
        viewer,
        query.targetType,
        query.targetId,
        query.limit,
      ),
    };
  });

  app.post("/api/v1/social/comments", async (request, reply) => {
    const viewer = requireAuth(request);
    const created = await ctx.socialComments.createComment(
      viewer,
      request.body,
    );
    reply.status(201);
    return { data: created };
  });

  app.patch("/api/v1/social/comments/:id", async (request) => {
    const viewer = requireAuth(request);
    const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
    return {
      data: await ctx.socialComments.editComment(viewer, id, request.body),
    };
  });

  app.delete("/api/v1/social/comments/:id", async (request) => {
    const viewer = requireAuth(request);
    const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
    await ctx.socialComments.deleteComment(viewer, id);
    return { data: { ok: true } };
  });

  app.post("/api/v1/social/reactions", async (request) => {
    const viewer = requireAuth(request);
    return {
      data: await ctx.socialComments.toggleReaction(viewer, request.body),
    };
  });

  // ---- Reported-Content Moderation ----

  app.post("/api/v1/social/reports", async (request, reply) => {
    const viewer = requireAuth(request);
    const report = await ctx.moderation.createReport(viewer, request.body);
    reply.status(201);
    return { data: report };
  });

  app.get("/api/v1/admin/moderation/reports", async (request) => {
    const viewer = requireAuth(request);
    ctx.authz.require(viewer, PERMISSIONS.USERS_READ);
    const { status, limit } = z
      .object({
        status: z
          .enum(["open", "reviewing", "resolved", "dismissed", "all"])
          .default("open"),
        limit: z.coerce.number().int().min(1).max(100).default(50),
      })
      .parse(request.query ?? {});
    return { data: await ctx.moderation.listReports(status, limit) };
  });

  app.post("/api/v1/admin/moderation/reports/:id/action", async (request) => {
    const viewer = requireAuth(request);
    ctx.authz.require(viewer, PERMISSIONS.USERS_WRITE);
    const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
    return {
      data: await ctx.moderation.decideReport(viewer, id, request.body),
    };
  });

  // --- Recommendations ---

  app.post("/api/v1/social/recommendations", async (request, reply) => {
    const viewer = requireAuth(request);
    const created = await ctx.socialRecommendations.create(
      viewer,
      request.body,
    );
    reply.status(201);
    return { data: created };
  });

  app.get("/api/v1/social/recommendations", async (request) => {
    const viewer = requireAuth(request);
    const { direction, state, limit } = z
      .object({
        direction: z.enum(["received", "sent"]).default("received"),
        state: z
          .enum([
            "pending",
            "seen",
            "added_to_wishlist",
            "already_consumed",
            "dismissed",
          ])
          .optional(),
        limit: z.coerce.number().int().min(1).max(100).default(50),
      })
      .parse(request.query ?? {});
    return {
      data: await ctx.socialRecommendations.listForUser(
        viewer,
        direction,
        state,
        limit,
      ),
    };
  });

  app.post("/api/v1/social/recommendations/:id/respond", async (request) => {
    const viewer = requireAuth(request);
    const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
    return {
      data: await ctx.socialRecommendations.respond(viewer, id, request.body),
    };
  });

  // --- Unified Invitations ---

  app.post("/api/v1/social/invitations", async (request, reply) => {
    const viewer = requireAuth(request);
    const created = await ctx.socialInvitations.create(viewer, request.body);
    reply.status(201);
    return { data: created };
  });

  app.get("/api/v1/social/invitations", async (request) => {
    const viewer = requireAuth(request);
    const { direction, state, limit } = z
      .object({
        direction: z.enum(["received", "sent"]).default("received"),
        state: z
          .enum([
            "pending",
            "accepted",
            "declined",
            "expired",
            "cancelled",
            "revoked",
          ])
          .optional(),
        limit: z.coerce.number().int().min(1).max(100).default(50),
      })
      .parse(request.query ?? {});
    return {
      data: await ctx.socialInvitations.listForUser(
        viewer,
        direction,
        state,
        limit,
      ),
    };
  });

  app.post("/api/v1/social/invitations/:id/respond", async (request) => {
    const viewer = requireAuth(request);
    const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
    return {
      data: await ctx.socialInvitations.respond(viewer, id, request.body),
    };
  });

  // --- Social Activity Feed, Work Context & Home Projection ---

  app.get("/api/v1/social/feed", async (request) => {
    const viewer = requireAuth(request);
    const { scope, domain, limit } = z
      .object({
        scope: z
          .enum(["following", "friends", "community"])
          .default("following"),
        domain: z
          .enum([
            "books",
            "comics",
            "audiobooks",
            "podcasts",
            "music",
            "movies",
            "tv",
            "clubs",
            "shelves",
            "universes",
            "goals",
            "challenges",
          ])
          .optional(),
        limit: z.coerce.number().int().min(1).max(100).default(40),
      })
      .parse(request.query ?? {});
    return {
      data: await ctx.socialActivity.getFeed(viewer, { scope, domain, limit }),
    };
  });

  app.get("/api/v1/social/works/:workType/:workId/context", async (request) => {
    const viewer = requireAuth(request);
    const { workType, workId } = z
      .object({
        workType: z.string().trim().min(1).max(40),
        workId: z.string().trim().min(1).max(200),
      })
      .parse(request.params);
    return {
      data: await ctx.socialActivity.getWorkSocialContext(
        viewer,
        workType,
        workId,
      ),
    };
  });

  app.get("/api/v1/social/home-projection", async (request) => {
    const viewer = requireAuth(request);
    return { data: await ctx.socialActivity.getHomeProjection(viewer) };
  });

  // --- Social Discovery ---

  app.get("/api/v1/social/discover", async (request) => {
    const viewer = requireAuth(request);
    const { q, limit } = z
      .object({
        q: z.string().trim().max(100).optional(),
        limit: z.coerce.number().int().min(1).max(50).default(25),
      })
      .parse(request.query ?? {});
    return {
      data: await ctx.socialDiscovery.discoverUsers(viewer, {
        query: q,
        limit,
      }),
    };
  });

  // --- Music Playlist Visibility & Collaboration ---

  app.patch("/api/v1/music/playlists/:id/visibility", async (request) => {
    const viewer = requireAuth(request);
    const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
    return {
      data: await ctx.musicPlaylistSocial.updateVisibility(
        viewer,
        id,
        request.body,
      ),
    };
  });

  app.post("/api/v1/music/playlists/:id/collaborators", async (request) => {
    const viewer = requireAuth(request);
    const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
    return {
      data: await ctx.musicPlaylistSocial.addCollaborator(
        viewer,
        id,
        request.body,
      ),
    };
  });

  app.delete(
    "/api/v1/music/playlists/:id/collaborators/:userId",
    async (request) => {
      const viewer = requireAuth(request);
      const { id, userId } = z
        .object({ id: z.string().uuid(), userId: z.string().uuid() })
        .parse(request.params);
      return {
        data: await ctx.musicPlaylistSocial.removeCollaborator(
          viewer,
          id,
          userId,
        ),
      };
    },
  );
}
