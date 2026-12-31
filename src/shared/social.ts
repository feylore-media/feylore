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
