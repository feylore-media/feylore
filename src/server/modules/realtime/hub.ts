import { randomUUID } from "node:crypto";
import { sql } from "drizzle-orm";
import pg from "pg";
import type { Database } from "../../db/client.js";
import type {
  RealtimeClientEvent,
  RealtimeSignalPayload,
  RealtimeTopic,
} from "../../../shared/realtime.js";

export const PG_REALTIME_CHANNEL = "feylore_realtime";

const MAX_CONNECTIONS_PER_USER = 8;
const MAX_WATCHED_USERS_PER_CONN = 200;
const MAX_WATCHED_CONVERSATIONS_PER_CONN = 100;
const MAX_RING_EVENTS = 250;
const MAX_RING_AGE_MS = 5 * 60_000;

export interface RealtimeSubscriber {
  id: string;
  viewerId: string;
  sessionId: string;
  watchedUsers: Set<string>;
  watchedConversations: Set<string>;
  watchedParties: Set<string>;
  watchedChannels: Set<string>;
  send: (event: RealtimeClientEvent) => boolean;
  close: () => void;
}

interface RingEntry {
  id: string;
  seq: number;
  createdAtMs: number;
  signal: RealtimeSignalPayload;
}

export type RealtimeSignalListener = (
  signal: RealtimeSignalPayload,
  eventId: string,
) => Promise<void> | void;

/**
 * Unified PostgreSQL LISTEN/NOTIFY-signaled Real-Time Hub.
 *
 * - PostgreSQL LISTEN/NOTIFY is strictly an ephemeral delivery signal (< 4 KiB),
 *   never durable storage.
 * - Authoritative state lives in PostgreSQL; on reconnect/restart out-of-window,
 *   clients receive `realtime.resync` and recover from durable DB queries.
 * - Enforces per-user connection limits, owner-verified subscription updates,
 *   and immediate teardown on session/user/membership revocation.
 */
export class RealtimeHub {
  private readonly connections = new Map<string, RealtimeSubscriber>();
  private readonly byViewer = new Map<string, Set<string>>();
  private readonly bySession = new Map<string, Set<string>>();
  private readonly byWatchedUser = new Map<string, Set<string>>();
  private readonly byWatchedConversation = new Map<string, Set<string>>();
  private readonly byWatchedParty = new Map<string, Set<string>>();
  private readonly byWatchedChannel = new Map<string, Set<string>>();

  private readonly epoch = randomUUID().slice(0, 8);
  private seq = 0;
  private readonly ring: RingEntry[] = [];
  private readonly signalListeners = new Set<RealtimeSignalListener>();

  private listenClient: pg.Client | undefined;
  private reconnectTimer: ReturnType<typeof setTimeout> | undefined;
  private reconnectAttempt = 0;
  private stopped = false;

  constructor(
    private readonly db: Database,
    private readonly connectionString?: string,
  ) {}

  async startListener(): Promise<void> {
    if (this.stopped || !this.connectionString || this.listenClient) return;
    const client = new pg.Client({ connectionString: this.connectionString });
    this.listenClient = client;

    client.on("notification", (msg) => {
      if (this.stopped || msg.channel !== PG_REALTIME_CHANNEL || !msg.payload) {
        return;
      }
      try {
        const signal = JSON.parse(msg.payload) as RealtimeSignalPayload;
        this.handleIncomingSignal(signal);
      } catch {
        // Ignore malformed notify payloads
      }
    });

    const scheduleReconnect = () => {
      if (this.listenClient === client) {
        this.listenClient = undefined;
      }
      void client.end().catch(() => {});
      if (this.stopped || this.reconnectTimer) return;
      const delayMs = Math.min(30_000, 1_000 * 2 ** this.reconnectAttempt);
      this.reconnectAttempt = Math.min(5, this.reconnectAttempt + 1);
      this.reconnectTimer = setTimeout(() => {
        this.reconnectTimer = undefined;
        void this.startListener();
      }, delayMs);
      this.reconnectTimer.unref();
    };

    client.on("error", scheduleReconnect);
    client.on("end", scheduleReconnect);

    try {
      await client.connect();
      await client.query(`LISTEN ${PG_REALTIME_CHANNEL}`);
      this.reconnectAttempt = 0;
    } catch {
      scheduleReconnect();
    }
  }

  async stop(): Promise<void> {
    this.stopped = true;
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = undefined;
    }
    if (this.listenClient) {
      const client = this.listenClient;
      this.listenClient = undefined;
      await client.end().catch(() => {});
    }
    for (const sub of this.connections.values()) {
      sub.close();
    }
    this.connections.clear();
    this.byViewer.clear();
    this.bySession.clear();
    this.byWatchedUser.clear();
    this.byWatchedConversation.clear();
    this.byWatchedParty.clear();
    this.byWatchedChannel.clear();
  }

  onSignal(listener: RealtimeSignalListener): () => void {
    this.signalListeners.add(listener);
    return () => {
      this.signalListeners.delete(listener);
    };
  }

  /**
   * Emits a compact delivery signal across processes via PG NOTIFY.
   * When no PG connection string listener is active (e.g. unit tests or same-process
   * inline dispatch), also dispatches locally if listener is not attached.
   */
  async publishSignal(signal: RealtimeSignalPayload): Promise<void> {
    const serialized = JSON.stringify(signal);
    if (serialized.length > 7_500) {
      // Never exceed PG 8KB NOTIFY payload limit; strip meta and send pointer only
      const compact: RealtimeSignalPayload = {
        topic: signal.topic,
        eventType: signal.eventType,
        targetUserIds: signal.targetUserIds,
        entityId: signal.entityId,
      };
      await this.emitPgNotify(JSON.stringify(compact));
    } else {
      await this.emitPgNotify(serialized);
    }

    if (!this.listenClient) {
      this.handleIncomingSignal(signal);
    }
  }

  private async emitPgNotify(payload: string): Promise<void> {
    await this.db
      .execute(sql`SELECT pg_notify(${PG_REALTIME_CHANNEL}, ${payload})`)
      .catch(() => {});
  }

  private nextEventId(): { id: string; seq: number } {
    this.seq += 1;
    return { id: `${this.epoch}-${this.seq}`, seq: this.seq };
  }

  private handleIncomingSignal(signal: RealtimeSignalPayload): void {
    const { id, seq } = this.nextEventId();
    const now = Date.now();
    this.ring.push({ id, seq, createdAtMs: now, signal });
    while (
      this.ring.length > MAX_RING_EVENTS ||
      (this.ring.length > 0 &&
        now - this.ring[0]!.createdAtMs > MAX_RING_AGE_MS)
    ) {
      this.ring.shift();
    }

    for (const listener of this.signalListeners) {
      void Promise.resolve(listener(signal, id)).catch(() => {});
    }

    // Default direct fanout for signals carrying safe inline delivery metadata
    if (signal.targetUserIds && signal.targetUserIds.length > 0) {
      for (const userId of signal.targetUserIds) {
        this.sendToUser(userId, {
          id,
          topic: signal.topic,
          type: signal.eventType,
          data: {
            entityId: signal.entityId ?? null,
            ...(signal.meta ?? {}),
          },
        });
      }
    }
  }

  /**
   * Checks whether `lastEventId` can be replayed from the in-memory ring buffer.
   * Returns `null` if the client must perform a durable DB `realtime.resync`.
   */
  getMissedSignalsForUser(
    userId: string,
    lastEventId: string | undefined,
  ): RealtimeClientEvent[] | null {
    if (!lastEventId) return [];
    const parts = lastEventId.split("-");
    if (parts.length !== 2 || parts[0] !== this.epoch) {
      return null;
    }
    const lastSeq = Number(parts[1]);
    if (!Number.isFinite(lastSeq)) return null;
    const oldestSeq = this.ring[0]?.seq ?? this.seq + 1;
    if (lastSeq < oldestSeq - 1) {
      return null;
    }

    const subIds = this.byViewer.get(userId);
    const watchedConvs = new Set<string>();
    const watchedUsers = new Set<string>();
    if (subIds) {
      for (const id of subIds) {
        const sub = this.connections.get(id);
        if (!sub) continue;
        for (const c of sub.watchedConversations) watchedConvs.add(c);
        for (const u of sub.watchedUsers) watchedUsers.add(u);
      }
    }

    const out: RealtimeClientEvent[] = [];
    for (const entry of this.ring) {
      if (entry.seq <= lastSeq) continue;
      const s = entry.signal;
      const matchesUser = s.targetUserIds?.includes(userId);
      const matchesConv =
        s.topic === "messaging" && s.entityId && watchedConvs.has(s.entityId);
      const matchesPresence =
        s.topic === "presence" && s.entityId && watchedUsers.has(s.entityId);
      if (matchesUser || matchesConv || matchesPresence) {
        out.push({
          id: entry.id,
          topic: s.topic,
          type: s.eventType,
          data: {
            entityId: s.entityId ?? null,
            ...(s.meta ?? {}),
          },
        });
      }
    }
    return out;
  }

  register(sub: RealtimeSubscriber): void {
    const existing = this.byViewer.get(sub.viewerId);
    if (existing && existing.size >= MAX_CONNECTIONS_PER_USER) {
      const oldestId = existing.values().next().value as string | undefined;
      if (oldestId) {
        const oldest = this.connections.get(oldestId);
        this.unregister(oldestId);
        oldest?.close();
      }
    }

    this.connections.set(sub.id, sub);
    this.addToIndex(this.byViewer, sub.viewerId, sub.id);
    this.addToIndex(this.bySession, sub.sessionId, sub.id);
    for (const u of sub.watchedUsers) {
      this.addToIndex(this.byWatchedUser, u.toLowerCase(), sub.id);
    }
    for (const c of sub.watchedConversations) {
      this.addToIndex(this.byWatchedConversation, c, sub.id);
    }
    for (const p of sub.watchedParties) {
      this.addToIndex(this.byWatchedParty, p, sub.id);
    }
    for (const ch of sub.watchedChannels) {
      this.addToIndex(this.byWatchedChannel, ch, sub.id);
    }
  }

  unregister(connectionId: string): void {
    const sub = this.connections.get(connectionId);
    if (!sub) return;
    this.connections.delete(connectionId);
    this.removeFromIndex(this.byViewer, sub.viewerId, connectionId);
    this.removeFromIndex(this.bySession, sub.sessionId, connectionId);
    for (const u of sub.watchedUsers) {
      this.removeFromIndex(this.byWatchedUser, u.toLowerCase(), connectionId);
    }
    for (const c of sub.watchedConversations) {
      this.removeFromIndex(this.byWatchedConversation, c, connectionId);
    }
    for (const p of sub.watchedParties) {
      this.removeFromIndex(this.byWatchedParty, p, connectionId);
    }
    for (const ch of sub.watchedChannels) {
      this.removeFromIndex(this.byWatchedChannel, ch, connectionId);
    }
  }

  /** Owner-verified subscription update (prevents connectionId IDOR). */
  updateSubscriptions(
    connectionId: string,
    viewerId: string,
    input: {
      watchUsers?: string[];
      watchConversations?: string[];
      watchParties?: string[];
      watchChannels?: string[];
    },
  ): boolean {
    const sub = this.connections.get(connectionId);
    if (!sub || sub.viewerId !== viewerId) return false;

    if (input.watchUsers !== undefined) {
      for (const old of sub.watchedUsers) {
        this.removeFromIndex(
          this.byWatchedUser,
          old.toLowerCase(),
          connectionId,
        );
      }
      sub.watchedUsers = new Set(
        input.watchUsers
          .map((u) => u.trim().toLowerCase())
          .filter(Boolean)
          .slice(0, MAX_WATCHED_USERS_PER_CONN),
      );
      for (const u of sub.watchedUsers) {
        this.addToIndex(this.byWatchedUser, u, connectionId);
      }
    }

    if (input.watchConversations !== undefined) {
      for (const old of sub.watchedConversations) {
        this.removeFromIndex(this.byWatchedConversation, old, connectionId);
      }
      sub.watchedConversations = new Set(
        input.watchConversations.slice(0, MAX_WATCHED_CONVERSATIONS_PER_CONN),
      );
      for (const c of sub.watchedConversations) {
        this.addToIndex(this.byWatchedConversation, c, connectionId);
      }
    }

    if (input.watchParties !== undefined) {
      for (const old of sub.watchedParties) {
        this.removeFromIndex(this.byWatchedParty, old, connectionId);
      }
      sub.watchedParties = new Set(input.watchParties.slice(0, 20));
      for (const p of sub.watchedParties) {
        this.addToIndex(this.byWatchedParty, p, connectionId);
      }
    }

    if (input.watchChannels !== undefined) {
      for (const old of sub.watchedChannels) {
        this.removeFromIndex(this.byWatchedChannel, old, connectionId);
      }
      sub.watchedChannels = new Set(input.watchChannels.slice(0, 20));
      for (const ch of sub.watchedChannels) {
        this.addToIndex(this.byWatchedChannel, ch, connectionId);
      }
    }

    return true;
  }

  sendToUser(userId: string, event: RealtimeClientEvent): void {
    const ids = this.byViewer.get(userId);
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

  getWatcherConnectionIds(topic: RealtimeTopic, key: string): string[] {
    const map =
      topic === "presence"
        ? this.byWatchedUser
        : topic === "messaging"
          ? this.byWatchedConversation
          : topic === "party"
            ? this.byWatchedParty
            : topic === "channel"
              ? this.byWatchedChannel
              : null;
    if (!map) return [];
    const set = map.get(topic === "presence" ? key.toLowerCase() : key);
    return set ? Array.from(set) : [];
  }

  getSubscriber(connectionId: string): RealtimeSubscriber | undefined {
    return this.connections.get(connectionId);
  }

  invalidateSession(sessionId: string): void {
    const ids = this.bySession.get(sessionId);
    if (!ids) return;
    for (const id of Array.from(ids)) {
      const sub = this.connections.get(id);
      if (sub) {
        sub.send({
          id: `${this.epoch}-revoke`,
          topic: "system",
          type: "session.revoked",
          data: { reason: "session_revoked" },
        });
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

  private addToIndex(
    map: Map<string, Set<string>>,
    key: string,
    connId: string,
  ): void {
    let set = map.get(key);
    if (!set) {
      set = new Set();
      map.set(key, set);
    }
    set.add(connId);
  }

  private removeFromIndex(
    map: Map<string, Set<string>>,
    key: string,
    connId: string,
  ): void {
    const set = map.get(key);
    if (!set) return;
    set.delete(connId);
    if (set.size === 0) map.delete(key);
  }
}
