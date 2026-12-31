import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { AppContext } from "../context.js";
import { requireAuth } from "./auth-hooks.js";
import { generateId } from "../security/crypto.js";
import { PERMISSIONS } from "../../shared/permissions.js";
import type { PlaybackPartyRealtimeEvent } from "../../shared/playback-party.js";

export function registerPlaybackPartyRoutes(
  app: FastifyInstance,
  ctx: AppContext,
) {
  app.get("/api/v1/clubs/:id/watch-parties", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.CLUBS_READ);
    const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
    return { data: await ctx.playbackParties.listForClub(user, id) };
  });

  app.post("/api/v1/clubs/:id/watch-parties", async (request, reply) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.CLUBS_WRITE);
    const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
    const body =
      typeof request.body === "object" && request.body !== null
        ? { ...(request.body as Record<string, unknown>), clubId: id }
        : { clubId: id };
    const partyId = await ctx.playbackParties.createParty(user, body);
    reply.status(201);
    return { data: { id: partyId } };
  });

  app.post("/api/v1/playback/parties", async (request, reply) => {
    const user = requireAuth(request);
    const partyId = await ctx.playbackParties.createParty(user, request.body);
    reply.status(201);
    return { data: { id: partyId } };
  });

  app.get("/api/v1/playback/parties/:partyId", async (request) => {
    const user = requireAuth(request);
    const { partyId } = z
      .object({ partyId: z.string().uuid() })
      .parse(request.params);
    return { data: await ctx.playbackParties.getDetail(user, partyId) };
  });

  app.patch("/api/v1/playback/parties/:partyId", async (request) => {
    const user = requireAuth(request);
    const { partyId } = z
      .object({ partyId: z.string().uuid() })
      .parse(request.params);
    return {
      data: await ctx.playbackParties.updateParty(user, partyId, request.body),
    };
  });

  app.post("/api/v1/playback/parties/:partyId/start", async (request) => {
    const user = requireAuth(request);
    const { partyId } = z
      .object({ partyId: z.string().uuid() })
      .parse(request.params);
    return { data: await ctx.playbackParties.startParty(user, partyId) };
  });

  app.post("/api/v1/playback/parties/:partyId/rsvp", async (request) => {
    const user = requireAuth(request);
    const { partyId } = z
      .object({ partyId: z.string().uuid() })
      .parse(request.params);
    return {
      data: await ctx.playbackParties.rsvp(user, partyId, request.body),
    };
  });

  app.post("/api/v1/playback/parties/:partyId/join", async (request) => {
    const user = requireAuth(request);
    const { partyId } = z
      .object({ partyId: z.string().uuid() })
      .parse(request.params);
    return { data: await ctx.playbackParties.joinParty(user, partyId) };
  });

  app.post("/api/v1/playback/parties/:partyId/leave", async (request) => {
    const user = requireAuth(request);
    const { partyId } = z
      .object({ partyId: z.string().uuid() })
      .parse(request.params);
    return { data: await ctx.playbackParties.leaveParty(user, partyId) };
  });

  app.post(
    "/api/v1/playback/parties/:partyId/transfer-host",
    async (request) => {
      const user = requireAuth(request);
      const { partyId } = z
        .object({ partyId: z.string().uuid() })
        .parse(request.params);
      return {
        data: await ctx.playbackParties.transferHost(
          user,
          partyId,
          request.body,
        ),
      };
    },
  );

  app.post("/api/v1/playback/parties/:partyId/cancel", async (request) => {
    const user = requireAuth(request);
    const { partyId } = z
      .object({ partyId: z.string().uuid() })
      .parse(request.params);
    await ctx.playbackParties.cancelParty(user, partyId);
    return { data: { ok: true } };
  });

  app.post("/api/v1/playback/parties/:partyId/end", async (request) => {
    const user = requireAuth(request);
    const { partyId } = z
      .object({ partyId: z.string().uuid() })
      .parse(request.params);
    await ctx.playbackParties.endParty(user, partyId);
    return { data: { ok: true } };
  });

  app.post("/api/v1/playback/parties/:partyId/control", async (request) => {
    const user = requireAuth(request);
    const { partyId } = z
      .object({ partyId: z.string().uuid() })
      .parse(request.params);
    return {
      data: await ctx.playbackParties.applyControl(user, partyId, request.body),
    };
  });

  app.get("/api/v1/playback/parties/:partyId/messages", async (request) => {
    const user = requireAuth(request);
    const { partyId } = z
      .object({ partyId: z.string().uuid() })
      .parse(request.params);
    const { limit } = z
      .object({ limit: z.coerce.number().int().min(1).max(50).default(50) })
      .parse(request.query);
    return {
      data: await ctx.playbackParties.listMessages(user, partyId, limit),
    };
  });

  app.post(
    "/api/v1/playback/parties/:partyId/messages",
    async (request, reply) => {
      const user = requireAuth(request);
      const { partyId } = z
        .object({ partyId: z.string().uuid() })
        .parse(request.params);
      const msg = await ctx.playbackParties.postMessage(
        user,
        partyId,
        request.body,
      );
      reply.status(201);
      return { data: msg };
    },
  );

  app.get(
    "/api/v1/playback/parties/:partyId/stream",
    async (request, reply) => {
      const user = requireAuth(request);
      const { partyId } = z
        .object({ partyId: z.string().uuid() })
        .parse(request.params);
      const detail = await ctx.playbackParties.getDetail(user, partyId);
      const connectionId = generateId();

      reply.hijack();
      const raw = reply.raw;
      raw.writeHead(200, {
        "Content-Type": "text/event-stream; charset=utf-8",
        "Cache-Control": "no-cache, no-transform",
        Connection: "keep-alive",
        "X-Accel-Buffering": "no",
      });

      const MAX_SSE_BUFFER_BYTES = 64 * 1024;
      const writeFrame = (eventName: string, data: unknown): boolean => {
        if (raw.destroyed || raw.writableEnded) return false;
        if (raw.writableLength > MAX_SSE_BUFFER_BYTES) return false;
        try {
          raw.write(`event: ${eventName}\ndata: ${JSON.stringify(data)}\n\n`);
          return true;
        } catch {
          return false;
        }
      };

      const sendEvent = (event: PlaybackPartyRealtimeEvent): boolean =>
        writeFrame(event.type, event);

      let closed = false;
      let keepaliveTimer: ReturnType<typeof setInterval> | null = null;
      const cleanup = () => {
        if (closed) return;
        closed = true;
        if (keepaliveTimer) clearInterval(keepaliveTimer);
        ctx.playbackPartyRealtime.unregister(connectionId);
        if (!raw.destroyed && !raw.writableEnded) {
          try {
            raw.end();
          } catch {
            // ignore
          }
        }
      };

      ctx.playbackPartyRealtime.register({
        id: connectionId,
        partyId,
        clubId: detail.clubId,
        viewerId: user.id,
        sessionId: user.sessionId,
        send: sendEvent,
        close: cleanup,
      });

      writeFrame("party.snapshot", { type: "party.snapshot", party: detail });

      keepaliveTimer = setInterval(() => {
        if (raw.destroyed || raw.writableEnded) {
          cleanup();
          return;
        }
        raw.write(": keepalive\n\n");
      }, 25_000);
      keepaliveTimer.unref();

      request.raw.on("close", cleanup);
      request.raw.on("aborted", cleanup);
    },
  );
}
