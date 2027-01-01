import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { AppContext } from "../context.js";
import { requireAuth } from "./auth-hooks.js";
import { NotFoundError } from "../../shared/errors.js";
import { generateId } from "../security/crypto.js";
import {
  presenceEndSchema,
  presenceHeartbeatSchema,
  presencePolicyUpdateSchema,
  presencePreferencesUpdateSchema,
  presenceStartSchema,
  presenceStatusUpdateSchema,
  presenceTouchSchema,
  type PresenceRealtimeEvent,
} from "../../shared/presence.js";
import { PERMISSIONS } from "../../shared/permissions.js";

function toPublicSession(row: {
  id: string;
  kind: string;
  workType: string;
  workId: string;
  expressionId: string | null;
  manifestationId: string | null;
  representationId: string | null;
  source: string;
  sourceInstance: string | null;
  startedAt: Date;
  lastEngagedAt: Date;
  lastHeartbeatAt: Date | null;
  expiresAt?: Date | null;
  endedAt: Date | null;
  metadata: unknown;
}) {
  return {
    id: row.id,
    kind: row.kind,
    workType: row.workType,
    workId: row.workId,
    expressionId: row.expressionId,
    manifestationId: row.manifestationId,
    representationId: row.representationId,
    source: row.source,
    sourceInstance: row.sourceInstance,
    startedAt: row.startedAt.toISOString(),
    lastEngagedAt: row.lastEngagedAt.toISOString(),
    lastHeartbeatAt: row.lastHeartbeatAt?.toISOString() ?? null,
    expiresAt: row.expiresAt?.toISOString() ?? null,
    endedAt: row.endedAt?.toISOString() ?? null,
    metadata: row.metadata ?? {},
  };
}

export function registerPresenceRoutes(app: FastifyInstance, ctx: AppContext) {
  // Internal producer API: Feylore Reader uses start/touch/end;
  // audio/video players use start/heartbeat/end.
  app.post("/api/v1/presence/start", async (request, reply) => {
    const user = requireAuth(request);
    const body = presenceStartSchema.parse(request.body);
    const session = await ctx.presence.startPresence(user.id, body);
    reply.status(201);
    return { data: toPublicSession(session) };
  });

  app.post("/api/v1/presence/touch", async (request) => {
    const user = requireAuth(request);
    const body = presenceTouchSchema.parse(request.body);
    const session = await ctx.presence.touchPresence(
      user.id,
      body.sessionId,
      body.metadata,
    );
    return { data: toPublicSession(session) };
  });

  app.post("/api/v1/presence/heartbeat", async (request) => {
    const user = requireAuth(request);
    const body = presenceHeartbeatSchema.parse(request.body);
    const session = await ctx.presence.heartbeatPresence(
      user.id,
      body.sessionId,
      body.metadata,
    );
    return { data: toPublicSession(session) };
  });

  app.post("/api/v1/presence/end", async (request) => {
    const user = requireAuth(request);
    const body = presenceEndSchema.parse(request.body);
    const session = await ctx.presence.endPresence(user.id, body.sessionId);
    return { data: toPublicSession(session) };
  });

  app.get("/api/v1/presence/me", async (request) => {
    const user = requireAuth(request);
    const [presence, active, snapshot] = await Promise.all([
      ctx.presence.resolvePresenceForViewer(user.id, user.id),
      ctx.presence.listActiveForViewer(user.id, user.id),
      ctx.presence.resolveSnapshotForViewer(user.id, user.id),
    ]);
    return { data: { presence, active, snapshot } };
  });

  app.patch("/api/v1/presence/status", async (request) => {
    const user = requireAuth(request);
    const body = presenceStatusUpdateSchema.parse(request.body);
    const status = await ctx.presence.updateUserStatusState(user.id, body);
    const snapshot = await ctx.presence.resolveSnapshotForViewer(
      user.id,
      user.id,
    );
    return { data: { status, snapshot } };
  });

  // Shared SSE presence stream (one connection per application shell).
  app.get("/api/v1/presence/stream", async (request, reply) => {
    const user = requireAuth(request);
    const query = z
      .object({
        watch: z.string().max(2000).optional(),
      })
      .parse(request.query ?? {});

    const initialTargets = Array.from(
      new Set(
        (query.watch ?? "")
          .split(",")
          .map((u) => u.trim().toLowerCase())
          .filter(Boolean),
      ),
    ).slice(0, 50);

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
      if (raw.writableLength > MAX_SSE_BUFFER_BYTES) {
        return false;
      }
      try {
        raw.write(`event: ${eventName}\ndata: ${JSON.stringify(data)}\n\n`);
        return true;
      } catch {
        return false;
      }
    };

    const sendEvent = (event: PresenceRealtimeEvent): boolean =>
      writeFrame(event.type, event);

    let closed = false;
    let keepaliveTimer: ReturnType<typeof setInterval> | null = null;
    const cleanup = () => {
      if (closed) return;
      closed = true;
      if (keepaliveTimer) clearInterval(keepaliveTimer);
      ctx.presenceRealtime.unregister(connectionId);
      if (!raw.destroyed && !raw.writableEnded) {
        try {
          raw.end();
        } catch {
          // ignore
        }
      }
    };

    ctx.presenceRealtime.register({
      id: connectionId,
      viewerId: user.id,
      sessionId: user.sessionId,
      watchedUserIds: new Set(initialTargets),
      send: sendEvent,
      close: cleanup,
      lastHeartbeatAt: Date.now(),
    });

    await ctx.presence.touchUserSeen(user.id);
    writeFrame("connected", { connectionId });

    // Deliver initial viewer-authorized snapshots for each watched target.
    for (const targetUserId of initialTargets) {
      if (closed) break;
      const resolved = await ctx.presence.resolveSnapshotByUserId(
        targetUserId,
        user.id,
      );
      if (resolved) {
        sendEvent(
          resolved.event.type === "presence.updated"
            ? {
                type: "presence.snapshot",
                userId: resolved.event.userId,
                snapshot: resolved.event.snapshot,
              }
            : resolved.event,
        );
      }
    }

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
  });

  app.post("/api/v1/presence/subscriptions", async (request) => {
    const user = requireAuth(request);
    const body = z
      .object({
        connectionId: z.string().uuid(),
        watch: z.array(z.string().min(1).max(64)).max(50),
      })
      .parse(request.body);
    const updated = ctx.presenceRealtime.updateSubscriptions(
      body.connectionId,
      user.id,
      body.watch,
    );
    if (!updated) throw new NotFoundError("Presence stream not found");
    const snapshots = [];
    for (const targetUserId of body.watch) {
      const resolved = await ctx.presence.resolveSnapshotByUserId(
        targetUserId,
        user.id,
      );
      if (resolved) snapshots.push(resolved.event);
    }
    return { data: { ok: true, snapshots } };
  });

  app.get("/api/v1/presence/friends", async (request) => {
    const user = requireAuth(request);
    const friends = await ctx.socialRelationships.listFriends(user.id, {
      limit: 100,
    });
    const snapshots = await ctx.presence.resolveSnapshotsForFriends(
      friends.map((f) => f.userId),
      user.id,
    );
    const items = friends.map((f) => ({
      userId: f.userId,
      displayName: f.displayName,
      discriminator: f.discriminator,
      profileHandle: f.profileHandle,
      avatarUrl: f.avatarUrl,
      cosmetics: f.cosmetics,
      snapshot: snapshots.get(f.userId) ?? null,
    }));
    return { data: items };
  });

  // Profile presence: enforced server-side (profile visibility + presence prefs + work access).
  app.get("/api/v1/users/:userId/presence", async (request) => {
    const { userId } = z
      .object({ userId: z.string().min(1) })
      .parse(request.params);
    const viewerId = request.user?.id ?? null;
    if (!viewerId) {
      throw new NotFoundError("Profile not found");
    }
    const profileUser = await ctx.profiles.findById(userId);
    if (!profileUser) throw new NotFoundError("Profile not found");
    const canView = await ctx.profiles.canViewProfileAsync(
      profileUser,
      viewerId,
    );
    if (!canView) throw new NotFoundError("Profile not found");
    const snapshot = await ctx.presence.resolveSnapshotForViewer(
      profileUser.id,
      viewerId,
    );
    if (!snapshot) return { data: null, snapshot: null };
    return { data: snapshot.primary, snapshot };
  });

  // User settings: presence is separate from profile/activity privacy.
  app.get("/api/v1/settings/presence", async (request) => {
    const user = requireAuth(request);
    const [prefs, policy] = await Promise.all([
      ctx.presence.getPreferences(user.id),
      ctx.presence.getPolicy(),
    ]);
    return { data: { ...prefs, instanceEnabled: policy.enabled } };
  });

  app.patch("/api/v1/settings/presence", async (request) => {
    const user = requireAuth(request);
    const body = presencePreferencesUpdateSchema.parse(request.body);
    const prefs = await ctx.presence.updatePreferences(user.id, body);
    return { data: prefs };
  });

  // Admin policy (small): enabled flag + timeouts. Heartbeat frequency is an
  // implementation contract, not an admin preference.
  app.get("/api/v1/admin/system/presence", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.SYSTEM_SETTINGS_READ);
    const policy = await ctx.presence.getPolicy();
    return { data: policy };
  });

  app.patch("/api/v1/admin/system/presence", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.SYSTEM_SETTINGS_WRITE);
    const body = presencePolicyUpdateSchema.parse(request.body);
    const policy = await ctx.presence.updatePolicy(body);
    return { data: policy };
  });
}
