import { z } from "zod";
import type { ProfileCosmetics } from "./profile-cosmetics.js";

export const SOCIAL_ACTIVITY_DOMAINS = [
  "books",
  "comics",
  "audiobooks",
  "podcasts",
  "music",
  "movies",
  "tv",
  "clubs",
  "shelves",
  "universes",
  "goals",
  "challenges",
] as const;

export type SocialActivityDomain = (typeof SOCIAL_ACTIVITY_DOMAINS)[number];

export const SOCIAL_ACTIVITY_TYPES = [
  "rating",
  "review",
  "quote",
  "completed",
  "shelf",
  "recommendation",
  "goal",
  "achievement",
  "club",
] as const;

export type SocialActivityType = (typeof SOCIAL_ACTIVITY_TYPES)[number];

export interface SocialRelationshipStatus {
  targetUserId: string;
  isFollowing: boolean;
  isFollower: boolean;
  /** Derived mutual friendship: A follows B AND B follows A. */
  isFriend: boolean;
  isMuted: boolean;
  isBlockedByViewer: boolean;
  hasBlockedViewer: boolean;
  followersCount: number;
  followingCount: number;
}

export interface SocialConnectionSummary {
  userId: string;
  displayName: string;
  discriminator: string;
  profileHandle: string;
  avatarUrl: string | null;
  pronouns: string | null;
  cosmetics: ProfileCosmetics | null;
  isFollowing: boolean;
  isFollower: boolean;
  isFriend: boolean;
  isMuted: boolean;
  connectedAt: string;
}

export interface SocialMutedUserSummary {
  userId: string;
  displayName: string;
  discriminator: string;
  profileHandle: string;
  avatarUrl: string | null;
  mutedAt: string;
}

export interface SocialActivitySubscriptionConfig {
  targetUserId: string;
  mediaDomains: SocialActivityDomain[];
  activityTypes: SocialActivityType[];
  notifyEnabled: boolean;
}

export const socialSubscriptionUpdateSchema = z.object({
  mediaDomains: z.array(z.enum(SOCIAL_ACTIVITY_DOMAINS)).max(20),
  activityTypes: z.array(z.enum(SOCIAL_ACTIVITY_TYPES)).max(20),
  notifyEnabled: z.boolean().default(true),
});

export const SOCIAL_COMMENT_TARGET_TYPES = [
  "review",
  "quote",
  "activity",
  "shelf",
  "universe",
  "profile",
] as const;
export type SocialCommentTargetType =
  (typeof SOCIAL_COMMENT_TARGET_TYPES)[number];

export const SOCIAL_REACTION_TARGET_TYPES = [
  "comment",
  "review",
  "quote",
  "activity",
  "shelf",
  "universe",
  "club_post",
] as const;
export type SocialReactionTargetType =
  (typeof SOCIAL_REACTION_TARGET_TYPES)[number];

export const createSocialCommentSchema = z.object({
  targetType: z.enum(SOCIAL_COMMENT_TARGET_TYPES),
  targetId: z.string().uuid(),
  parentCommentId: z.string().uuid().optional(),
  body: z.string().trim().min(1).max(2000),
  spoilerProtected: z.boolean().default(false),
});

export const editSocialCommentSchema = z.object({
  body: z.string().trim().min(1).max(2000),
  spoilerProtected: z.boolean().optional(),
});

export const toggleSocialReactionSchema = z.object({
  targetType: z.enum(SOCIAL_REACTION_TARGET_TYPES),
  targetId: z.string().uuid(),
  emoji: z.string().trim().min(1).max(16),
});

export interface SocialReactionSummary {
  emoji: string;
  count: number;
  viewerReacted: boolean;
}

export interface SocialCommentPublic {
  id: string;
  targetType: SocialCommentTargetType;
  targetId: string;
  parentCommentId: string | null;
  authorUserId: string;
  authorDisplayName: string;
  authorDiscriminator: string;
  authorProfileHandle: string;
  authorAvatarUrl: string | null;
  authorCosmetics: ProfileCosmetics | null;
  body: string;
  spoilerProtected: boolean;
  blockedByViewer: boolean;
  reactions: SocialReactionSummary[];
  editedAt: string | null;
  deletedAt: string | null;
  createdAt: string;
}

export const REPORT_TARGET_TYPES = [
  "comment",
  "message",
  "review",
  "quote",
  "profile",
  "club_topic",
  "club_post",
  "user",
] as const;
export type ReportTargetType = (typeof REPORT_TARGET_TYPES)[number];

export const REPORT_REASONS = [
  "harassment",
  "spam",
  "hate_speech",
  "unmarked_spoiler",
  "privacy_violation",
  "other",
] as const;
export type ReportReason = (typeof REPORT_REASONS)[number];

export const MODERATION_ACTION_TYPES = [
  "dismiss",
  "hide_content",
  "delete_content",
  "warn",
  "suspend",
] as const;
export type ModerationActionType = (typeof MODERATION_ACTION_TYPES)[number];

export const createContentReportSchema = z.object({
  targetType: z.enum(REPORT_TARGET_TYPES),
  targetId: z.string().uuid(),
  reason: z.enum(REPORT_REASONS),
  details: z.string().trim().max(1000).optional(),
});

export const moderationDecisionSchema = z.object({
  actionType: z.enum(MODERATION_ACTION_TYPES),
  reason: z.string().trim().max(500).optional(),
});

export interface ContentReportPublic {
  id: string;
  targetType: ReportTargetType;
  targetId: string;
  reason: ReportReason;
  details: string | null;
  status: string;
  reportedSnapshot: Record<string, unknown> | null;
  createdAt: string;
  resolvedAt: string | null;
  reporter: {
    id: string;
    displayName: string;
    discriminator: string;
    profileHandle: string;
  };
}
