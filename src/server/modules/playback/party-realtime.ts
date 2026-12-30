import type { PlaybackPartyRealtimeEvent } from "../../../shared/playback-party.js";

export interface PlaybackPartySubscriber {
  id: string;
  partyId: string;
  clubId: string | null;
  viewerId: string;
  sessionId: string;
  send: (event: PlaybackPartyRealtimeEvent) => boolean;
  close: () => void;
}

const MAX_CONNECTIONS_PER_USER = 8;

/**
 * In-process SSE hub for synchronized playback parties.
 *
 * - Enforces bounded connections per user.
 * - Supports immediate teardown on session revocation, user disable,
 *   Club membership removal, or party end/cancellation.
 */
export class PlaybackPartyRealtimeHub {
  private readonly connections = new Map<string, PlaybackPartySubscriber>();
  private readonly byParty = new Map<string, Set<string>>();
  private readonly byViewer = new Map<string, Set<string>>();
  private readonly bySession = new Map<string, Set<string>>();

  getStats() {
    return {
      totalConnections: this.connections.size,
      activeParties: this.byParty.size,
      activeUsers: this.byViewer.size,
    };
  }

  isUserConnected(partyId: string, userId: string): boolean {
    const ids = this.byParty.get(partyId);
    if (!ids) return false;
    for (const id of ids) {
      const sub = this.connections.get(id);
      if (sub?.viewerId === userId) return true;
    }
    return false;
  }

  register(sub: PlaybackPartySubscriber): void {
    const existingIds = this.byViewer.get(sub.viewerId);
    if (existingIds && existingIds.size >= MAX_CONNECTIONS_PER_USER) {
      const oldestId = existingIds.values().next().value as string | undefined;
      if (oldestId) {
        const oldest = this.connections.get(oldestId);
        this.unregister(oldestId);
        oldest?.close();
      }
    }

    this.connections.set(sub.id, sub);

    for (const [map, key] of [
      [this.byParty, sub.partyId],
      [this.byViewer, sub.viewerId],
      [this.bySession, sub.sessionId],
    ] as const) {
      let set = map.get(key);
      if (!set) {
        set = new Set();
        map.set(key, set);
      }
      set.add(sub.id);
    }
  }

  unregister(connectionId: string): void {
    const sub = this.connections.get(connectionId);
    if (!sub) return;
    this.connections.delete(connectionId);

    for (const [map, key] of [
      [this.byParty, sub.partyId],
      [this.byViewer, sub.viewerId],
      [this.bySession, sub.sessionId],
    ] as const) {
      const set = map.get(key);
      if (set) {
        set.delete(connectionId);
        if (set.size === 0) map.delete(key);
      }
    }
  }

  broadcast(partyId: string, event: PlaybackPartyRealtimeEvent): void {
    const ids = this.byParty.get(partyId);
    if (!ids) return;
    for (const id of Array.from(ids)) {
      const sub = this.connections.get(id);
      if (!sub) continue;
      if (!sub.send(event)) {
        this.unregister(id);
        sub.close();
      }
    }
  }

  closeParty(
    partyId: string,
    status: "ended" | "cancelled",
    reason?: string,
  ): void {
    const ids = this.byParty.get(partyId);
    if (!ids) return;
    for (const id of Array.from(ids)) {
      const sub = this.connections.get(id);
      if (sub) {
        sub.send({ type: "party.ended", status, reason });
        this.unregister(id);
        sub.close();
      }
    }
  }

  invalidateSession(sessionId: string): void {
    const ids = this.bySession.get(sessionId);
    if (!ids) return;
    for (const id of Array.from(ids)) {
      const sub = this.connections.get(id);
      if (sub) {
        this.unregister(id);
        sub.close();
      }
    }
  }

  invalidateViewer(viewerId: string): void {
    const ids = this.byViewer.get(viewerId);
    if (!ids) return;
    for (const id of Array.from(ids)) {
      const sub = this.connections.get(id);
      if (sub) {
        this.unregister(id);
        sub.close();
      }
    }
  }

  invalidateClubMember(clubId: string, userId: string): void {
    const ids = this.byViewer.get(userId);
    if (!ids) return;
    for (const id of Array.from(ids)) {
      const sub = this.connections.get(id);
      if (sub && sub.clubId === clubId) {
        sub.send({
          type: "party.ended",
          status: "cancelled",
          reason: "membership_revoked",
        });
        this.unregister(id);
        sub.close();
      }
    }
  }
}
