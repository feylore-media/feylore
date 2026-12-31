import { randomUUID } from "node:crypto";
import type { FastifyInstance } from "fastify";
import { NotFoundError } from "../../shared/errors.js";
import {
  realtimeSubscriptionsSchema,
  type RealtimeClientEvent,
} from "../../shared/realtime.js";
import type { AppContext } from "../context.js";
import { requireAuth } from "./auth-hooks.js";

const MAX_SSE_BUFFER_BYTES = 64 * 1024;
const HEARTBEAT_MS = 25_000;

export function registerRealtimeRoutes(app: FastifyInstance, ctx: AppContext) {
  app.get("/api/v1/realtime/stream", async (request, reply) => {
    const user = requireAuth(request);
    const lastEventIdHeader = request.headers["last-event-id"];
    const lastEventId = Array.isArray(lastEventIdHeader)
      ? lastEventIdHeader[0]
      : lastEventIdHeader;

    reply.hijack();
    const raw = reply.raw;
    raw.writeHead(200, {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    });

    const connectionId = randomUUID();
    let closed = false;
    let keepaliveTimer: ReturnType<typeof setInterval> | null = null;

    const writeEvent = (event: RealtimeClientEvent): boolean => {
      if (closed || raw.destroyed || raw.writableEnded) return false;
      if (raw.writableLength > MAX_SSE_BUFFER_BYTES) return false;
      try {
        raw.write(
          `id: ${event.id}\nevent: ${event.type}\ndata: ${JSON.stringify(event.data)}\n\n`,
        );
        return true;
      } catch {
        return false;
      }
    };

    const cleanup = () => {
      if (closed) return;
      closed = true;
      if (keepaliveTimer) {
        clearInterval(keepaliveTimer);
        keepaliveTimer = null;
      }
      ctx.realtime.unregister(connectionId);
      try {
        if (!raw.writableEnded) raw.end();
      } catch {
        // ignore
      }
    };

    ctx.realtime.register({
      id: connectionId,
      viewerId: user.id,
      sessionId: user.sessionId,
      watchedUsers: new Set(),
      watchedConversations: new Set(),
      watchedParties: new Set(),
      watchedChannels: new Set(),
      send: writeEvent,
      close: cleanup,
    });

    writeEvent({
      id: `${Date.now()}-0`,
      topic: "system",
      type: "realtime.connected",
      data: { connectionId },
    });

    if (lastEventId) {
      const missed = ctx.realtime.getMissedSignalsForUser(user.id, lastEventId);
      if (missed === null) {
        writeEvent({
          id: `${Date.now()}-resync`,
          topic: "system",
          type: "realtime.resync",
          data: { reason: "cursor_out_of_window" },
        });
      } else {
        for (const event of missed) {
          writeEvent(event);
        }
      }
    }

    keepaliveTimer = setInterval(() => {
      if (closed || raw.destroyed || raw.writableEnded) {
        cleanup();
        return;
      }
      try {
        raw.write(": keepalive\n\n");
      } catch {
        cleanup();
      }
    }, HEARTBEAT_MS);
    keepaliveTimer.unref();

    request.raw.on("close", cleanup);
    request.raw.on("aborted", cleanup);
  });

  app.post("/api/v1/realtime/subscriptions", async (request) => {
    const user = requireAuth(request);
    const body = realtimeSubscriptionsSchema.parse(request.body ?? {});
    const updated = ctx.realtime.updateSubscriptions(
      body.connectionId,
      user.id,
      {
        watchUsers: body.watchUsers,
        watchConversations: body.watchConversations,
        watchParties: body.watchParties,
        watchChannels: body.watchChannels,
      },
    );
    if (!updated) {
      throw new NotFoundError("Realtime stream not found");
    }

    const presenceSnapshots = [];
    if (body.watchUsers && body.watchUsers.length > 0) {
      for (const targetUserId of body.watchUsers) {
        const resolved = await ctx.presence.resolveSnapshotByUserId(
          targetUserId,
          user.id,
        );
        if (resolved) presenceSnapshots.push(resolved.event);
      }
    }

    return {
      data: {
        ok: true,
        presenceSnapshots,
      },
    };
  });
}
