import type { PresenceRealtimeEvent } from "../../../shared/presence.js";

export interface PresenceSubscriber {
  id: string;
  viewerId: string;
  sessionId: string;
  watchedUsernames: Set<string>;
  send: (event: PresenceRealtimeEvent) => boolean;
  close: () => void;
  lastHeartbeatAt: number;
}

export interface PresenceSnapshotResolver {
  resolveSnapshotByUsername(
    ownerUsername: string,
    viewerId: string,
  ): Promise<{
    event: PresenceRealtimeEvent;
  } | null>;
}

const MAX_WATCHED_PER_CONNECTION = 50;
const MAX_CONNECTIONS_PER_USER = 8;

/**
 * Transport-independent in-process presence event hub.
 *
 * - Enforces bounded connections per user and bounded watch targets per stream.
 * - Resolves viewer-specific authorization and redaction before every push.
 * - Supports immediate invalidation on privacy, module, access, or session revocation.
 * - Designed to accept an optional PostgreSQL LISTEN/NOTIFY bridge without Redis.
 */
export class PresenceRealtimeHub {
  private readonly connections = new Map<string, PresenceSubscriber>();
  private readonly byViewer = new Map<string, Set<string>>();
  private readonly bySession = new Map<string, Set<string>>();
  private readonly byWatchedUsername = new Map<string, Set<string>>();
  private resolver: PresenceSnapshotResolver | null = null;

  setResolver(resolver: PresenceSnapshotResolver): void {
    this.resolver = resolver;
  }

  hasActiveConnection(userId: string): boolean {
    const ids = this.byViewer.get(userId);
    return !!ids && ids.size > 0;
  }

  getStats() {
    return {
      totalConnections: this.connections.size,
      activeUsers: this.byViewer.size,
      watchedTargets: this.byWatchedUsername.size,
    };
  }

  register(sub: PresenceSubscriber): void {
    // Enforce bounded connections per user (evict oldest if needed).
    const existingIds = this.byViewer.get(sub.viewerId);
    if (existingIds && existingIds.size >= MAX_CONNECTIONS_PER_USER) {
      const oldestId = existingIds.values().next().value as string | undefined;
      if (oldestId) {
        const oldest = this.connections.get(oldestId);
        this.unregister(oldestId);
        oldest?.close();
      }
    }

    // Clamp watched usernames to bounded set.
    if (sub.watchedUsernames.size > MAX_WATCHED_PER_CONNECTION) {
      const clamped = new Set(
        Array.from(sub.watchedUsernames).slice(0, MAX_WATCHED_PER_CONNECTION),
      );
      sub.watchedUsernames = clamped;
    }

    this.connections.set(sub.id, sub);

    let viewerSet = this.byViewer.get(sub.viewerId);
    if (!viewerSet) {
      viewerSet = new Set();
      this.byViewer.set(sub.viewerId, viewerSet);
    }
    viewerSet.add(sub.id);

    let sessionSet = this.bySession.get(sub.sessionId);
    if (!sessionSet) {
      sessionSet = new Set();
      this.bySession.set(sub.sessionId, sessionSet);
    }
    sessionSet.add(sub.id);

    for (const raw of sub.watchedUsernames) {
      const username = raw.toLowerCase();
      let targetSet = this.byWatchedUsername.get(username);
      if (!targetSet) {
        targetSet = new Set();
        this.byWatchedUsername.set(username, targetSet);
      }
      targetSet.add(sub.id);
    }
  }

  updateSubscriptions(
    connectionId: string,
    viewerId: string,
    usernames: string[],
  ): boolean {
    const sub = this.connections.get(connectionId);
    if (!sub || sub.viewerId !== viewerId) return false;

    for (const oldRaw of sub.watchedUsernames) {
      const old = oldRaw.toLowerCase();
      const set = this.byWatchedUsername.get(old);
      if (set) {
        set.delete(connectionId);
        if (set.size === 0) this.byWatchedUsername.delete(old);
      }
    }

    const next = new Set(
      usernames
        .map((u) => u.trim().toLowerCase())
        .filter(Boolean)
        .slice(0, MAX_WATCHED_PER_CONNECTION),
    );
    sub.watchedUsernames = next;

    for (const username of next) {
      let set = this.byWatchedUsername.get(username);
      if (!set) {
        set = new Set();
        this.byWatchedUsername.set(username, set);
      }
      set.add(connectionId);
    }
    return true;
  }

  unregister(connectionId: string): void {
    const sub = this.connections.get(connectionId);
    if (!sub) return;
    this.connections.delete(connectionId);

    const viewerSet = this.byViewer.get(sub.viewerId);
    if (viewerSet) {
      viewerSet.delete(connectionId);
      if (viewerSet.size === 0) this.byViewer.delete(sub.viewerId);
    }

    const sessionSet = this.bySession.get(sub.sessionId);
    if (sessionSet) {
      sessionSet.delete(connectionId);
      if (sessionSet.size === 0) this.bySession.delete(sub.sessionId);
    }

    for (const raw of sub.watchedUsernames) {
      const username = raw.toLowerCase();
      const targetSet = this.byWatchedUsername.get(username);
      if (targetSet) {
        targetSet.delete(connectionId);
        if (targetSet.size === 0) this.byWatchedUsername.delete(username);
      }
    }
  }

  /** Immediately terminate all SSE connections bound to a revoked/logged-out session. */
  invalidateSession(sessionId: string): void {
    const ids = this.bySession.get(sessionId);
    if (!ids) return;
    for (const id of Array.from(ids)) {
      const sub = this.connections.get(id);
      if (sub) {
        sub.send({
          type: "presence.removed",
          username: "*",
          reason: "session_revoked",
        });
        this.unregister(id);
        sub.close();
      }
    }
  }

  /** Immediately terminate all SSE connections for a disabled/revoked user. */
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

  /** Terminate all SSE connections for a user except the current active session. */
  invalidateViewerExceptSession(viewerId: string, keepSessionId: string): void {
    const ids = this.byViewer.get(viewerId);
    if (!ids) return;
    for (const id of Array.from(ids)) {
      const sub = this.connections.get(id);
      if (sub && sub.sessionId !== keepSessionId) {
        this.unregister(id);
        sub.close();
      }
    }
  }

  /**
   * Re-evaluate and push viewer-authorized presence update/removal to every
   * subscriber currently watching `ownerUsername`.
   */
  async publishForUsername(
    ownerUsername: string,
    fallbackRemovalReason:
      | "ended"
      | "expired"
      | "privacy"
      | "access_revoked"
      | "module_disabled"
      | "invisible" = "ended",
  ): Promise<number> {
    const key = ownerUsername.toLowerCase();
    const subIds = this.byWatchedUsername.get(key);
    if (!subIds || subIds.size === 0 || !this.resolver) return 0;

    let delivered = 0;
    for (const id of Array.from(subIds)) {
      const sub = this.connections.get(id);
      if (!sub) continue;
      try {
        const resolved = await this.resolver.resolveSnapshotByUsername(
          key,
          sub.viewerId,
        );
        const event: PresenceRealtimeEvent = resolved?.event ?? {
          type: "presence.removed",
          username: key,
          reason: fallbackRemovalReason,
        };
        if (sub.send(event)) {
          delivered++;
        } else {
          // Slow consumer or broken socket: evict cleanly to bound memory.
          this.unregister(id);
          sub.close();
        }
      } catch {
        // Never leak errors or fail remaining subscribers.
      }
    }
    return delivered;
  }

  /** Broadcast re-evaluation across all currently watched usernames (e.g. module toggle). */
  async publishAllWatched(
    reason:
      "module_disabled" | "privacy" | "access_revoked" = "module_disabled",
  ): Promise<void> {
    const usernames = Array.from(this.byWatchedUsername.keys());
    for (const username of usernames) {
      await this.publishForUsername(username, reason);
    }
  }
}
