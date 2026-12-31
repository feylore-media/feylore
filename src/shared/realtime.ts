import { z } from "zod";

export const REALTIME_MAX_WATCHED_USERS = 200;
export const REALTIME_MAX_WATCHED_CONVERSATIONS = 100;

export const realtimeSubscriptionsSchema = z.object({
  connectionId: z.string().uuid(),
  watchUsers: z
    .array(z.string().min(1).max(64))
    .max(REALTIME_MAX_WATCHED_USERS)
    .optional(),
  watchConversations: z
    .array(z.string().uuid())
    .max(REALTIME_MAX_WATCHED_CONVERSATIONS)
    .optional(),
  watchParties: z.array(z.string().uuid()).max(20).optional(),
  watchChannels: z.array(z.string().uuid()).max(20).optional(),
});

export type RealtimeSubscriptionsInput = z.infer<
  typeof realtimeSubscriptionsSchema
>;

export type RealtimeTopic =
  | "presence"
  | "notifications"
  | "messaging"
  | "invitations"
  | "social"
  | "party"
  | "channel"
  | "system";

export interface RealtimeSignalPayload {
  topic: RealtimeTopic;
  eventType: string;
  targetUserIds?: string[];
  entityId?: string;
  /** Optional small inline metadata (never secrets or full private payloads). */
  meta?: Record<string, unknown>;
}

export interface RealtimeClientEvent {
  id: string;
  topic: RealtimeTopic;
  type: string;
  data: Record<string, unknown>;
}
