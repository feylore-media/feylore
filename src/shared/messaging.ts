import { z } from "zod";
import type { ProfileCosmetics } from "./profile-cosmetics.js";
import type { ResolvedMention } from "./mentions.js";

export const CONVERSATION_KINDS = ["direct", "group"] as const;
export type ConversationKind = (typeof CONVERSATION_KINDS)[number];

export const CONVERSATION_PARTICIPANT_ROLES = [
  "owner",
  "admin",
  "member",
] as const;
export type ConversationParticipantRole =
  (typeof CONVERSATION_PARTICIPANT_ROLES)[number];

export const CONVERSATION_MEMBERSHIP_STATES = [
  "pending_request",
  "active",
  "left",
  "removed",
] as const;
export type ConversationMembershipState =
  (typeof CONVERSATION_MEMBERSHIP_STATES)[number];

export const DM_POLICIES = [
  "anyone",
  "followers",
  "friends",
  "nobody",
] as const;
export type DmPolicy = (typeof DM_POLICIES)[number];

export const GROUP_INVITE_POLICIES = [
  "friends",
  "followers",
  "nobody",
] as const;
export type GroupInvitePolicy = (typeof GROUP_INVITE_POLICIES)[number];

export const MESSAGE_ORIGIN_KINDS = [
  "local",
  "federated",
  "external_bridge",
] as const;
export type MessageOriginKind = (typeof MESSAGE_ORIGIN_KINDS)[number];

export const STRUCTURED_OBJECT_KINDS = [
  "work",
  "person",
  "shelf",
  "universe",
  "playlist",
  "quote",
  "recommendation",
  "invitation",
  "poll",
] as const;
export type StructuredObjectKind = (typeof STRUCTURED_OBJECT_KINDS)[number];

export const structuredMessageObjectSchema = z.object({
  kind: z.enum(STRUCTURED_OBJECT_KINDS),
  entityType: z.string().min(1).max(64).optional(),
  entityId: z.string().min(1).max(128).optional(),
  title: z.string().min(1).max(200).optional(),
  subtitle: z.string().max(200).optional(),
  href: z.string().max(300).optional(),
});

export type StructuredMessageObject = z.infer<
  typeof structuredMessageObjectSchema
>;

export const EXPERIENCE_EXPANSION_KINDS = [
  "club",
  "club_read",
  "playback_party",
  "shelf",
  "playlist",
  "challenge",
] as const;
export type ExperienceExpansionKind =
  (typeof EXPERIENCE_EXPANSION_KINDS)[number];

export const createDirectConversationSchema = z.object({
  targetUserId: z.string().uuid(),
});

export const createGroupConversationSchema = z.object({
  title: z.string().trim().min(1).max(100),
  participantUserIds: z.array(z.string().uuid()).min(1).max(50),
});

export const sendMessageSchema = z
  .object({
    body: z.string().max(4000).default(""),
    replyToMessageId: z.string().uuid().optional(),
    spoilerProtected: z.boolean().default(false),
    structuredObject: structuredMessageObjectSchema.optional(),
    poll: z
      .object({
        question: z.string().trim().min(1).max(240),
        options: z.array(z.string().trim().min(1).max(100)).min(2).max(10),
        allowsMultiple: z.boolean().default(false),
        closesInMinutes: z.number().int().min(5).max(43200).optional(),
      })
      .optional(),
  })
  .refine(
    (v) =>
      v.body.trim().length > 0 ||
      Boolean(v.structuredObject) ||
      Boolean(v.poll),
    { message: "Message must contain text, a media reference, or a poll" },
  );

export const editMessageSchema = z.object({
  body: z.string().trim().min(1).max(4000),
  spoilerProtected: z.boolean().optional(),
});

export const messagingPreferencesUpdateSchema = z.object({
  dmPolicy: z.enum(DM_POLICIES).optional(),
  groupInvitePolicy: z.enum(GROUP_INVITE_POLICIES).optional(),
  readReceiptsEnabled: z.boolean().optional(),
  typingIndicatorsEnabled: z.boolean().optional(),
});

export type MessagingPreferencesUpdate = z.infer<
  typeof messagingPreferencesUpdateSchema
>;

export interface ConversationParticipantPublic {
  userId: string;
  displayName: string;
  discriminator: string;
  profileHandle: string;
  avatarUrl: string | null;
  cosmetics: ProfileCosmetics | null;
  role: ConversationParticipantRole;
  membershipState: ConversationMembershipState;
  lastReadMessageId: string | null;
  lastReadAt: string | null;
  joinedAt: string;
}

export interface MessageReactionSummary {
  emoji: string;
  count: number;
  viewerReacted: boolean;
}

export interface ConversationPollPublic {
  id: string;
  question: string;
  options: Array<{
    index: number;
    label: string;
    votes: number;
    viewerVoted: boolean;
  }>;
  allowsMultiple: boolean;
  closesAt: string | null;
  closedAt: string | null;
}

export interface ConversationMessagePublic {
  id: string;
  conversationId: string;
  senderUserId: string;
  senderDisplayName: string;
  senderDiscriminator: string;
  senderProfileHandle: string;
  senderAvatarUrl: string | null;
  senderCosmetics: ProfileCosmetics | null;
  replyToMessageId: string | null;
  body: string;
  spoilerProtected: boolean;
  blockedByViewer: boolean;
  structuredObject: StructuredMessageObject | null;
  poll: ConversationPollPublic | null;
  mentions: ResolvedMention[];
  reactions: MessageReactionSummary[];
  originKind: MessageOriginKind;
  originRef: Record<string, unknown> | null;
  pinnedAt: string | null;
  editedAt: string | null;
  deletedAt: string | null;
  createdAt: string;
}

export interface ConversationSummaryPublic {
  id: string;
  kind: ConversationKind;
  title: string | null;
  ownerUserId: string | null;
  viewerRole: ConversationParticipantRole;
  viewerMembershipState: ConversationMembershipState;
  unreadCount: number;
  mutedUntil: string | null;
  archivedAt: string | null;
  lastMessageAt: string | null;
  lastMessagePreview: string | null;
  participants: ConversationParticipantPublic[];
  createdAt: string;
}

export interface ConversationExperienceLinkPublic {
  id: string;
  conversationId: string;
  experienceKind: ExperienceExpansionKind;
  experienceId: string;
  createdByUserId: string;
  createdAt: string;
}
