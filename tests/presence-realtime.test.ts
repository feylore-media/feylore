import { describe, it, expect, vi } from "vitest";
import { PresenceRealtimeHub } from "../src/server/modules/presence/realtime.js";
import type { PresenceRealtimeEvent } from "../src/shared/presence.js";

describe("PresenceRealtimeHub", () => {
  it("enforces bounded connections per user and bounded watch targets", () => {
    const hub = new PresenceRealtimeHub();
    const closed: string[] = [];
    const manyTargets = Array.from({ length: 80 }, (_, i) => `user_${i}`);

    for (let i = 0; i < 10; i++) {
      const id = `conn-${i}`;
      hub.register({
        id,
        viewerId: "viewer-1",
        sessionId: `sess-${i}`,
        watchedUsernames: new Set(manyTargets),
        send: () => true,
        close: () => closed.push(id),
        lastHeartbeatAt: Date.now(),
      });
    }

    const stats = hub.getStats();
    // Bounded to MAX_CONNECTIONS_PER_USER (8) and MAX_WATCHED_PER_CONNECTION (50)
    expect(stats.totalConnections).toBe(8);
    expect(stats.watchedTargets).toBe(50);
    expect(closed).toEqual(["conn-0", "conn-1"]);
  });

  it("immediately invalidates connections bound to a revoked session", () => {
    const hub = new PresenceRealtimeHub();
    const events: PresenceRealtimeEvent[] = [];
    const closeSpy = vi.fn();

    hub.register({
      id: "conn-revoked",
      viewerId: "viewer-1",
      sessionId: "sess-revoked",
      watchedUsernames: new Set(["alice"]),
      send: (ev) => {
        events.push(ev);
        return true;
      },
      close: closeSpy,
      lastHeartbeatAt: Date.now(),
    });

    expect(hub.hasActiveConnection("viewer-1")).toBe(true);
    hub.invalidateSession("sess-revoked");
    expect(closeSpy).toHaveBeenCalledTimes(1);
    expect(events[0]).toEqual({
      type: "presence.removed",
      username: "*",
      reason: "session_revoked",
    });
    expect(hub.hasActiveConnection("viewer-1")).toBe(false);
  });

  it("delivers bounded viewer-filtered fanout to subscribed watchers only", async () => {
    const hub = new PresenceRealtimeHub();
    hub.setResolver({
      resolveSnapshotByUsername: async (username, viewerId) => {
        if (viewerId === "viewer-blocked") {
          return {
            event: {
              type: "presence.removed",
              username,
              reason: "privacy",
            },
          };
        }
        return {
          event: {
            type: "presence.updated",
            username,
            snapshot: {
              username,
              availability: "online",
              customStatus: null,
              primary: null,
              activities: [],
            },
          },
        };
      },
    });

    const receivedAllowed: PresenceRealtimeEvent[] = [];
    const receivedBlocked: PresenceRealtimeEvent[] = [];
    const receivedUnrelated: PresenceRealtimeEvent[] = [];

    hub.register({
      id: "c1",
      viewerId: "viewer-allowed",
      sessionId: "s1",
      watchedUsernames: new Set(["alice"]),
      send: (e) => {
        receivedAllowed.push(e);
        return true;
      },
      close: () => {},
      lastHeartbeatAt: Date.now(),
    });
    hub.register({
      id: "c2",
      viewerId: "viewer-blocked",
      sessionId: "s2",
      watchedUsernames: new Set(["alice"]),
      send: (e) => {
        receivedBlocked.push(e);
        return true;
      },
      close: () => {},
      lastHeartbeatAt: Date.now(),
    });
    hub.register({
      id: "c3",
      viewerId: "viewer-other",
      sessionId: "s3",
      watchedUsernames: new Set(["charlie"]),
      send: (e) => {
        receivedUnrelated.push(e);
        return true;
      },
      close: () => {},
      lastHeartbeatAt: Date.now(),
    });

    const count = await hub.publishForUsername("alice");
    expect(count).toBe(2);
    expect(receivedAllowed[0]?.type).toBe("presence.updated");
    expect(receivedBlocked[0]?.type).toBe("presence.removed");
    expect(receivedUnrelated).toHaveLength(0);
  });

  it("evicts slow or broken consumers when send returns false", async () => {
    const hub = new PresenceRealtimeHub();
    hub.setResolver({
      resolveSnapshotByUsername: async (username) => ({
        event: {
          type: "presence.updated",
          username,
          snapshot: {
            username,
            availability: "online",
            customStatus: null,
            primary: null,
            activities: [],
          },
        },
      }),
    });

    const slowClose = vi.fn();
    const healthyEvents: PresenceRealtimeEvent[] = [];

    hub.register({
      id: "slow-conn",
      viewerId: "viewer-slow",
      sessionId: "sess-slow",
      watchedUsernames: new Set(["alice"]),
      send: () => false,
      close: slowClose,
      lastHeartbeatAt: Date.now(),
    });
    hub.register({
      id: "healthy-conn",
      viewerId: "viewer-healthy",
      sessionId: "sess-healthy",
      watchedUsernames: new Set(["alice"]),
      send: (ev) => {
        healthyEvents.push(ev);
        return true;
      },
      close: () => {},
      lastHeartbeatAt: Date.now(),
    });

    expect(hub.getStats().totalConnections).toBe(2);
    await hub.publishForUsername("alice");
    expect(slowClose).toHaveBeenCalledTimes(1);
    expect(hub.hasActiveConnection("viewer-slow")).toBe(false);
    expect(hub.hasActiveConnection("viewer-healthy")).toBe(true);
    expect(healthyEvents).toHaveLength(1);
  });
});
