import type { PresenceRealtimeEvent } from "../../../shared/presence.js";

export interface PresenceSubscriber {
  id: string;
  viewerId: string;
  sessionId: string;
  watchedUserIds: Set<string>;
  send: (event: PresenceRealtimeEvent) => boolean;
  close: () => void;
  lastHeartbeatAt: number;
}

export interface PresenceSnapshotResolver {
  resolveSnapshotByUserId(
    ownerUserId: string,
    viewerId: string,
  ): Promise<{
    event: PresenceRealtimeEvent;
  } | null>;
}

const MAX_WATCHED_PER_CONNECTION = 50;
const MAX_CONNECTIONS_PER_USER = 8;

/**
 * Transport-independent presence event hub keyed by immutable `userId`.
 *
 * - Enforces bounded connections per user and bounded watch targets per stream.
 * - Resolves viewer-specific authorization and redaction before every push.
 * - Supports immediate invalidation on privacy, module, access, or session revocation.
 */
export class PresenceRealtimeHub {
  private readonly connections = new Map<string, PresenceSubscriber>();
  private readonly byViewer = new Map<string, Set<string>>();
  private readonly bySession = new Map<string, Set<string>>();
  private readonly byWatchedUserId = new Map<string, Set<string>>();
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
      watchedTargets: this.byWatchedUserId.size,
    };
  }

  register(sub: PresenceSubscriber): void {
    const existingIds = this.byViewer.get(sub.viewerId);
    if (existingIds && existingIds.size >= MAX_CONNECTIONS_PER_USER) {
      const oldestId = existingIds.values().next().value as string | undefined;
      if (oldestId) {
        const oldest = this.connections.get(oldestId);
        this.unregister(oldestId);
        oldest?.close();
      }
    }

    if (sub.watchedUserIds.size > MAX_WATCHED_PER_CONNECTION) {
      sub.watchedUserIds = new Set(
        Array.from(sub.watchedUserIds).slice(0, MAX_WATCHED_PER_CONNECTION),
      );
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

    for (const targetUserId of sub.watchedUserIds) {
      let targetSet = this.byWatchedUserId.get(targetUserId);
      if (!targetSet) {
        targetSet = new Set();
        this.byWatchedUserId.set(targetUserId, targetSet);
      }
      targetSet.add(sub.id);
    }
  }

  updateSubscriptions(
    connectionId: string,
    viewerId: string,
    userIds: string[],
  ): boolean {
    const sub = this.connections.get(connectionId);
    if (!sub || sub.viewerId !== viewerId) return false;

    for (const old of sub.watchedUserIds) {
      const set = this.byWatchedUserId.get(old);
      if (set) {
        set.delete(connectionId);
        if (set.size === 0) this.byWatchedUserId.delete(old);
      }
    }

    const next = new Set(
      userIds
        .map((u) => u.trim())
        .filter(Boolean)
        .slice(0, MAX_WATCHED_PER_CONNECTION),
    );
    sub.watchedUserIds = next;

    for (const targetUserId of next) {
      let set = this.byWatchedUserId.get(targetUserId);
      if (!set) {
        set = new Set();
        this.byWatchedUserId.set(targetUserId, set);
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

    for (const targetUserId of sub.watchedUserIds) {
      const targetSet = this.byWatchedUserId.get(targetUserId);
      if (targetSet) {
        targetSet.delete(connectionId);
        if (targetSet.size === 0) this.byWatchedUserId.delete(targetUserId);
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
          userId: "*",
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
   * subscriber currently watching `ownerUserId`.
   */
  async publishForUser(
    ownerUserId: string,
    fallbackRemovalReason:
      | "ended"
      | "expired"
      | "privacy"
      | "access_revoked"
      | "module_disabled"
      | "invisible" = "ended",
  ): Promise<number> {
    const subIds = this.byWatchedUserId.get(ownerUserId);
    if (!subIds || subIds.size === 0 || !this.resolver) return 0;

    let delivered = 0;
    for (const id of Array.from(subIds)) {
      const sub = this.connections.get(id);
      if (!sub) continue;
      try {
        const resolved = await this.resolver.resolveSnapshotByUserId(
          ownerUserId,
          sub.viewerId,
        );
        const event: PresenceRealtimeEvent = resolved?.event ?? {
          type: "presence.removed",
          userId: ownerUserId,
          reason: fallbackRemovalReason,
        };
        if (sub.send(event)) {
          delivered++;
        } else {
          this.unregister(id);
          sub.close();
        }
      } catch {
        // Never leak errors or fail remaining subscribers.
      }
    }
    return delivered;
  }

  /** Re-evaluate all watched targets (e.g., after module enablement or policy change). */
  async publishAllWatched(
    fallbackRemovalReason:
      | "ended"
      | "expired"
      | "privacy"
      | "access_revoked"
      | "module_disabled"
      | "invisible" = "module_disabled",
  ): Promise<void> {
    for (const ownerUserId of Array.from(this.byWatchedUserId.keys())) {
      await this.publishForUser(ownerUserId, fallbackRemovalReason);
    }
  }
}
