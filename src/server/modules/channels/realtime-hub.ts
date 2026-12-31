import type { ServerResponse } from "node:http";
import { AppError } from "../../../shared/errors.js";
import type { FeyloreChannelChatMessagePublic } from "../../../shared/live-tv-channels.js";

const MAX_CONNECTIONS_PER_USER_PER_CHANNEL = 4;
const MAX_CONNECTIONS_PER_CHANNEL = 250;
const MAX_SSE_BUFFER_BYTES = 64 * 1024;
const HEARTBEAT_INTERVAL_MS = 25_000;

export type ChannelRealtimeEvent =
  | { type: "viewer_count"; viewerCount: number }
  | { type: "chat_message"; message: FeyloreChannelChatMessagePublic }
  | { type: "chat_deleted"; messageId: string }
  | {
      type: "announcement";
      announcement: {
        id: string;
        kind: "pinned" | "scheduled" | "repeating" | "ticker";
        message: string;
      };
    }
  | { type: "schedule_revision"; revisionNumber: number }
  | { type: "chat_settings"; enabled: boolean; slowModeSeconds: number };

interface ChannelSubscriber {
  id: string;
  userId: string;
  sessionId?: string;
  res: ServerResponse;
}

/**
 * Lightweight, zero-DB-polling in-memory SSE room hub for Feylore Channels.
 * When nobody is watching a channel, zero timers, zero sockets, and zero
 * memory structures exist for that channel.
 */
export class ChannelRealtimeHub {
  private readonly rooms = new Map<string, Map<string, ChannelSubscriber>>();
  private readonly lastChatPostAt = new Map<string, number>();
  private heartbeatTimer: ReturnType<typeof setInterval> | null = null;

  private ensureHeartbeat() {
    if (this.heartbeatTimer) return;
    this.heartbeatTimer = setInterval(() => {
      for (const [channelId, subs] of this.rooms.entries()) {
        for (const [subId, sub] of subs.entries()) {
          if (sub.res.writableEnded || sub.res.destroyed) {
            subs.delete(subId);
            continue;
          }
          try {
            sub.res.write(": ping\n\n");
          } catch {
            subs.delete(subId);
          }
        }
        if (subs.size === 0) {
          this.rooms.delete(channelId);
        }
      }
      if (this.rooms.size === 0 && this.heartbeatTimer) {
        clearInterval(this.heartbeatTimer);
        this.heartbeatTimer = null;
      }
    }, HEARTBEAT_INTERVAL_MS);
    this.heartbeatTimer.unref();
  }

  getViewerCount(channelId: string): number {
    const subs = this.rooms.get(channelId);
    if (!subs || subs.size === 0) return 0;
    const distinctUsers = new Set<string>();
    for (const sub of subs.values()) {
      distinctUsers.add(sub.userId);
    }
    return distinctUsers.size;
  }

  subscribe(
    channelId: string,
    userId: string,
    subId: string,
    res: ServerResponse,
    sessionId?: string,
  ): () => void {
    let subs = this.rooms.get(channelId);
    if (!subs) {
      subs = new Map();
      this.rooms.set(channelId, subs);
    }

    if (subs.size >= MAX_CONNECTIONS_PER_CHANNEL) {
      throw new AppError(
        "TOO_MANY_REQUESTS",
        "Channel room is at maximum capacity",
        429,
      );
    }

    let userConns = 0;
    for (const s of subs.values()) {
      if (s.userId === userId) userConns++;
    }
    if (userConns >= MAX_CONNECTIONS_PER_USER_PER_CHANNEL) {
      // Evict oldest connection for this user on this channel
      for (const [oldId, s] of subs.entries()) {
        if (s.userId === userId) {
          try {
            s.res.end();
          } catch {
            // ignore
          }
          subs.delete(oldId);
          break;
        }
      }
    }

    subs.set(subId, { id: subId, userId, sessionId, res });
    this.ensureHeartbeat();

    this.broadcast(channelId, {
      type: "viewer_count",
      viewerCount: this.getViewerCount(channelId),
    });

    let cleaned = false;
    return () => {
      if (cleaned) return;
      cleaned = true;
      const room = this.rooms.get(channelId);
      if (!room) return;
      room.delete(subId);
      if (room.size === 0) {
        this.rooms.delete(channelId);
        if (this.rooms.size === 0 && this.heartbeatTimer) {
          clearInterval(this.heartbeatTimer);
          this.heartbeatTimer = null;
        }
      } else {
        this.broadcast(channelId, {
          type: "viewer_count",
          viewerCount: this.getViewerCount(channelId),
        });
      }
    };
  }

  enforceChatRateLimit(
    channelId: string,
    userId: string,
    slowModeSeconds: number,
    canModerate: boolean,
  ): void {
    if (canModerate) return;
    const minGapMs = Math.max(1_000, slowModeSeconds * 1_000);
    const key = `${channelId}:${userId}`;
    const now = Date.now();
    const prev = this.lastChatPostAt.get(key) ?? 0;
    if (now - prev < minGapMs) {
      const waitSec = Math.ceil((minGapMs - (now - prev)) / 1000);
      throw new AppError(
        "TOO_MANY_REQUESTS",
        `Slow mode active: wait ${waitSec}s before sending another message`,
        429,
      );
    }
    if (this.lastChatPostAt.size > 5_000) {
      this.lastChatPostAt.clear();
    }
    this.lastChatPostAt.set(key, now);
  }

  broadcast(channelId: string, event: ChannelRealtimeEvent): void {
    const subs = this.rooms.get(channelId);
    if (!subs || subs.size === 0) return;
    const payload = `data: ${JSON.stringify(event)}\n\n`;
    for (const [subId, sub] of subs.entries()) {
      if (
        sub.res.writableEnded ||
        sub.res.destroyed ||
        sub.res.writableLength > MAX_SSE_BUFFER_BYTES
      ) {
        try {
          sub.res.end();
        } catch {
          // ignore
        }
        subs.delete(subId);
        continue;
      }
      try {
        sub.res.write(payload);
      } catch {
        subs.delete(subId);
      }
    }
  }

  invalidateSession(sessionId: string): void {
    for (const [channelId, subs] of this.rooms.entries()) {
      for (const [subId, sub] of subs.entries()) {
        if (sub.sessionId === sessionId) {
          try {
            sub.res.end();
          } catch {
            // ignore
          }
          subs.delete(subId);
        }
      }
      if (subs.size === 0) this.rooms.delete(channelId);
    }
  }

  invalidateViewer(userId: string): void {
    for (const [channelId, subs] of this.rooms.entries()) {
      for (const [subId, sub] of subs.entries()) {
        if (sub.userId === userId) {
          try {
            sub.res.end();
          } catch {
            // ignore
          }
          subs.delete(subId);
        }
      }
      if (subs.size === 0) this.rooms.delete(channelId);
    }
  }

  invalidateViewerExceptSession(userId: string, keepSessionId: string): void {
    for (const [channelId, subs] of this.rooms.entries()) {
      for (const [subId, sub] of subs.entries()) {
        if (sub.userId === userId && sub.sessionId !== keepSessionId) {
          try {
            sub.res.end();
          } catch {
            // ignore
          }
          subs.delete(subId);
        }
      }
      if (subs.size === 0) this.rooms.delete(channelId);
    }
  }

  closeAll(): void {
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
    for (const subs of this.rooms.values()) {
      for (const sub of subs.values()) {
        try {
          sub.res.end();
        } catch {
          // ignore
        }
      }
    }
    this.rooms.clear();
    this.lastChatPostAt.clear();
  }
}
