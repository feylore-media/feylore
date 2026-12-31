import { describe, expect, it, vi } from "vitest";
import type { Database } from "../src/server/db/client.js";
import { RealtimeHub } from "../src/server/modules/realtime/hub.js";
import type { RealtimeClientEvent } from "../src/shared/realtime.js";

function createMockDb() {
  return {
    execute: vi.fn().mockResolvedValue({ rows: [] }),
  } as unknown as Database;
}

describe("RealtimeHub", () => {
  it("enforces owner verification on updateSubscriptions", () => {
    const hub = new RealtimeHub(createMockDb());
    hub.register({
      id: "conn-1",
      viewerId: "user-a",
      sessionId: "sess-a",
      watchedUsers: new Set(),
      watchedConversations: new Set(),
      watchedParties: new Set(),
      watchedChannels: new Set(),
      send: () => true,
      close: () => {},
    });

    expect(
      hub.updateSubscriptions("conn-1", "user-b", { watchUsers: ["maya"] }),
    ).toBe(false);
    expect(hub.getWatcherConnectionIds("presence", "maya")).toEqual([]);

    expect(
      hub.updateSubscriptions("conn-1", "user-a", { watchUsers: ["maya"] }),
    ).toBe(true);
    expect(hub.getWatcherConnectionIds("presence", "maya")).toEqual(["conn-1"]);
  });

  it("replays missed signals within epoch and signals resync on restart epoch mismatch", async () => {
    const db = createMockDb();
    const hub = new RealtimeHub(db);
    const received: RealtimeClientEvent[] = [];

    hub.register({
      id: "conn-1",
      viewerId: "user-a",
      sessionId: "sess-a",
      watchedUsers: new Set(),
      watchedConversations: new Set(),
      watchedParties: new Set(),
      watchedChannels: new Set(),
      send: (ev) => {
        received.push(ev);
        return true;
      },
      close: () => {},
    });

    await hub.publishSignal({
      topic: "notifications",
      eventType: "notification.created",
      targetUserIds: ["user-a"],
      entityId: "notif-1",
      meta: { unreadCount: 1 },
    });
    await hub.publishSignal({
      topic: "notifications",
      eventType: "notification.created",
      targetUserIds: ["user-a"],
      entityId: "notif-2",
      meta: { unreadCount: 2 },
    });

    expect(received).toHaveLength(2);
    const firstId = received[0]!.id;

    const missed = hub.getMissedSignalsForUser("user-a", firstId);
    expect(missed).not.toBeNull();
    expect(missed).toHaveLength(1);
    expect(missed![0]!.data.entityId).toBe("notif-2");

    // Epoch from a prior process before restart triggers durable DB resync
    expect(hub.getMissedSignalsForUser("user-a", "old-epoch-1")).toBeNull();
  });

  it("tears down connections on session and viewer revocation", () => {
    const hub = new RealtimeHub(createMockDb());
    const closedA1 = vi.fn();
    const closedA2 = vi.fn();
    const receivedA1: RealtimeClientEvent[] = [];

    hub.register({
      id: "conn-a1",
      viewerId: "user-a",
      sessionId: "sess-1",
      watchedUsers: new Set(),
      watchedConversations: new Set(),
      watchedParties: new Set(),
      watchedChannels: new Set(),
      send: (ev) => {
        receivedA1.push(ev);
        return true;
      },
      close: closedA1,
    });
    hub.register({
      id: "conn-a2",
      viewerId: "user-a",
      sessionId: "sess-2",
      watchedUsers: new Set(),
      watchedConversations: new Set(),
      watchedParties: new Set(),
      watchedChannels: new Set(),
      send: () => true,
      close: closedA2,
    });

    hub.invalidateViewerExceptSession("user-a", "sess-1");
    expect(closedA2).toHaveBeenCalledTimes(1);
    expect(closedA1).not.toHaveBeenCalled();

    hub.invalidateSession("sess-1");
    expect(closedA1).toHaveBeenCalledTimes(1);
    expect(receivedA1.some((e) => e.type === "session.revoked")).toBe(true);
  });
});
