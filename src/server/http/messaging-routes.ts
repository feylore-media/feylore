import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { AppContext } from "../context.js";
import { requireAuth } from "./auth-hooks.js";
import { EXPERIENCE_EXPANSION_KINDS } from "../../shared/messaging.js";

export function registerMessagingRoutes(app: FastifyInstance, ctx: AppContext) {
  app.get("/api/v1/settings/messaging", async (request) => {
    const user = requireAuth(request);
    return { data: await ctx.messaging.getPreferences(user.id) };
  });

  app.patch("/api/v1/settings/messaging", async (request) => {
    const user = requireAuth(request);
    return {
      data: await ctx.messaging.updatePreferences(user.id, request.body),
    };
  });

  const queryBool = z
    .union([z.boolean(), z.enum(["true", "false", "1", "0"])])
    .transform((v) => v === true || v === "true" || v === "1");

  app.get("/api/v1/conversations", async (request) => {
    const user = requireAuth(request);
    const query = z
      .object({
        includeArchived: queryBool.default(false),
        requestsOnly: queryBool.default(false),
      })
      .parse(request.query ?? {});
    return {
      data: await ctx.messaging.listConversations(user.id, query),
    };
  });

  app.post("/api/v1/conversations/direct", async (request, reply) => {
    const user = requireAuth(request);
    const conv = await ctx.messaging.createOrOpenDirectConversation(
      user,
      request.body,
    );
    reply.status(201);
    return { data: conv };
  });

  app.post("/api/v1/conversations/group", async (request, reply) => {
    const user = requireAuth(request);
    const conv = await ctx.messaging.createGroupConversation(
      user,
      request.body,
    );
    reply.status(201);
    return { data: conv };
  });

  app.get("/api/v1/conversations/:id", async (request) => {
    const user = requireAuth(request);
    const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
    return { data: await ctx.messaging.getConversationSummary(user.id, id) };
  });

  app.post("/api/v1/conversations/:id/request", async (request) => {
    const user = requireAuth(request);
    const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
    const { accept } = z.object({ accept: z.boolean() }).parse(request.body);
    return { data: await ctx.messaging.respondToRequest(user, id, accept) };
  });

  app.post("/api/v1/conversations/:id/participants", async (request) => {
    const user = requireAuth(request);
    const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
    const { userIds } = z
      .object({ userIds: z.array(z.string().uuid()).min(1).max(20) })
      .parse(request.body);
    return { data: await ctx.messaging.addParticipants(user, id, userIds) };
  });

  app.delete(
    "/api/v1/conversations/:id/participants/:userId",
    async (request) => {
      const user = requireAuth(request);
      const { id, userId } = z
        .object({ id: z.string().uuid(), userId: z.string().uuid() })
        .parse(request.params);
      await ctx.messaging.removeParticipant(user, id, userId);
      return { data: { ok: true } };
    },
  );

  app.post("/api/v1/conversations/:id/leave", async (request) => {
    const user = requireAuth(request);
    const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
    await ctx.messaging.leaveConversation(user, id);
    return { data: { ok: true } };
  });

  app.post("/api/v1/conversations/:id/transfer-owner", async (request) => {
    const user = requireAuth(request);
    const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
    const { newOwnerUserId } = z
      .object({ newOwnerUserId: z.string().uuid() })
      .parse(request.body);
    await ctx.messaging.transferOwnership(user, id, newOwnerUserId);
    return { data: { ok: true } };
  });

  app.get("/api/v1/conversations/:id/messages", async (request) => {
    const user = requireAuth(request);
    const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
    const query = z
      .object({
        before: z.string().optional(),
        after: z.string().optional(),
        limit: z.coerce.number().int().min(1).max(100).default(50),
      })
      .parse(request.query ?? {});
    return { data: await ctx.messaging.listMessages(user.id, id, query) };
  });

  app.get("/api/v1/conversations/:id/search", async (request) => {
    const user = requireAuth(request);
    const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
    const { q, limit } = z
      .object({
        q: z.string().min(1).max(200),
        limit: z.coerce.number().int().min(1).max(50).default(25),
      })
      .parse(request.query ?? {});
    return {
      data: await ctx.messaging.searchMessages(user.id, id, q, limit),
    };
  });

  app.post("/api/v1/conversations/:id/messages", async (request, reply) => {
    const user = requireAuth(request);
    const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
    const msg = await ctx.messaging.sendMessage(user, id, request.body);
    reply.status(201);
    return { data: msg };
  });

  app.patch(
    "/api/v1/conversations/:id/messages/:messageId",
    async (request) => {
      const user = requireAuth(request);
      const { id, messageId } = z
        .object({ id: z.string().uuid(), messageId: z.string().uuid() })
        .parse(request.params);
      return {
        data: await ctx.messaging.editMessage(
          user,
          id,
          messageId,
          request.body,
        ),
      };
    },
  );

  app.delete(
    "/api/v1/conversations/:id/messages/:messageId",
    async (request) => {
      const user = requireAuth(request);
      const { id, messageId } = z
        .object({ id: z.string().uuid(), messageId: z.string().uuid() })
        .parse(request.params);
      await ctx.messaging.deleteMessage(user, id, messageId);
      return { data: { ok: true } };
    },
  );

  app.post(
    "/api/v1/conversations/:id/messages/:messageId/pin",
    async (request) => {
      const user = requireAuth(request);
      const { id, messageId } = z
        .object({ id: z.string().uuid(), messageId: z.string().uuid() })
        .parse(request.params);
      return { data: await ctx.messaging.togglePin(user, id, messageId) };
    },
  );

  app.post(
    "/api/v1/conversations/:id/messages/:messageId/reactions",
    async (request) => {
      const user = requireAuth(request);
      const { id, messageId } = z
        .object({ id: z.string().uuid(), messageId: z.string().uuid() })
        .parse(request.params);
      const { emoji } = z
        .object({ emoji: z.string().min(1).max(16) })
        .parse(request.body);
      return {
        data: await ctx.messaging.toggleReaction(user, id, messageId, emoji),
      };
    },
  );

  app.post("/api/v1/conversations/:id/polls/:pollId/vote", async (request) => {
    const user = requireAuth(request);
    const { id, pollId } = z
      .object({ id: z.string().uuid(), pollId: z.string().uuid() })
      .parse(request.params);
    const { optionIndex } = z
      .object({ optionIndex: z.number().int().min(0).max(20) })
      .parse(request.body);
    return {
      data: await ctx.messaging.votePoll(user, id, pollId, optionIndex),
    };
  });

  app.post("/api/v1/conversations/:id/read", async (request) => {
    const user = requireAuth(request);
    const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
    const { messageId } = z
      .object({ messageId: z.string().uuid() })
      .parse(request.body);
    await ctx.messaging.markRead(user.id, id, messageId);
    return { data: { ok: true } };
  });

  app.post("/api/v1/conversations/:id/typing", async (request) => {
    const user = requireAuth(request);
    const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
    await ctx.messaging.sendTypingIndicator(user.id, id);
    return { data: { ok: true } };
  });

  app.patch("/api/v1/conversations/:id/mute", async (request) => {
    const user = requireAuth(request);
    const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
    const { mutedMinutes } = z
      .object({ mutedMinutes: z.number().int().min(0).max(525600).nullable() })
      .parse(request.body);
    const mutedUntil =
      mutedMinutes && mutedMinutes > 0
        ? new Date(Date.now() + mutedMinutes * 60_000)
        : null;
    await ctx.messaging.setMuted(user.id, id, mutedUntil);
    return { data: { mutedUntil: mutedUntil?.toISOString() ?? null } };
  });

  app.patch("/api/v1/conversations/:id/archive", async (request) => {
    const user = requireAuth(request);
    const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
    const { archived } = z
      .object({ archived: z.boolean() })
      .parse(request.body);
    await ctx.messaging.setArchived(user.id, id, archived);
    return { data: { archived } };
  });

  app.get("/api/v1/conversations/:id/experiences", async (request) => {
    const user = requireAuth(request);
    const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
    return { data: await ctx.conversationExpansion.listLinks(user, id) };
  });

  app.post("/api/v1/conversations/:id/experiences", async (request, reply) => {
    const user = requireAuth(request);
    const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
    const body = z
      .object({
        experienceKind: z.enum(EXPERIENCE_EXPANSION_KINDS),
        experienceId: z.string().uuid(),
      })
      .parse(request.body);
    const link = await ctx.conversationExpansion.linkExperience(
      user,
      id,
      body.experienceKind,
      body.experienceId,
    );
    reply.status(201);
    return { data: link };
  });
}
