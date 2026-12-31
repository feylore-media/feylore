import { z } from "zod";
import type { ResolvedMention } from "./mentions.js";
import type { ProfileCosmetics } from "./profile-cosmetics.js";

export type PlaybackPartyMediaKind = "video" | "audio";
export type PlaybackPartyStatus =
  "scheduled" | "active" | "ended" | "cancelled";
export type PlaybackPartyState = "playing" | "paused";
export type PlaybackPartyRole = "host" | "cohost" | "participant";
export type PlaybackPartyRsvp = "invited" | "going" | "maybe" | "declined";

export interface PlaybackPartySyncState {
  playbackState: PlaybackPartyState;
  positionSeconds: number;
  playbackRate: number;
  stateUpdatedAt: string;
  syncRevision: number;
  serverTime: string;
}

export interface PlaybackPartyParticipantPublic {
  userId: string;
  displayName: string;
  discriminator?: string | null;
  profileHandle?: string | null;
  avatarUrl: string | null;
  cosmetics?: ProfileCosmetics | null;
  role: PlaybackPartyRole;
  rsvpStatus: PlaybackPartyRsvp;
  joinedAt: string | null;
  leftAt: string | null;
  isConnected: boolean;
}

export interface PlaybackPartyMediaAccess {
  authorized: boolean;
  reason?: string;
  representationId?: string;
  fileId?: string;
  durationSeconds?: number | null;
  hostDurationSeconds?: number | null;
  cutMismatchWarning?: boolean;
}

export interface PlaybackPartyMessagePublic {
  id: string;
  partyId: string;
  authorUserId: string;
  authorDisplayName: string;
  authorDiscriminator?: string | null;
  authorProfileHandle?: string | null;
  authorCosmetics?: ProfileCosmetics | null;
  body: string;
  mentions: ResolvedMention[];
  createdAt: string;
}

export interface PlaybackPartySummary {
  id: string;
  hostUserId: string;
  clubId: string | null;
  clubReadId: string | null;
  clubOccurrenceId: string | null;
  mediaKind: PlaybackPartyMediaKind;
  workSubjectType: string;
  workSubjectId: string;
  workTitle: string;
  workSubtitle?: string | null;
  coverFileId?: string | null;
  title: string;
  status: PlaybackPartyStatus;
  scheduledStartAt: string | null;
  startedAt: string | null;
  endedAt: string | null;
  cancelledAt: string | null;
  participantCount: number;
  goingCount: number;
  canControl: boolean;
  canManage: boolean;
  viewerRsvp: PlaybackPartyRsvp | null;
  viewerJoined: boolean;
  createdAt: string;
}

export interface PlaybackPartyDetail extends PlaybackPartySummary {
  sync: PlaybackPartySyncState;
  participants: PlaybackPartyParticipantPublic[];
  viewerMediaAccess: PlaybackPartyMediaAccess;
}

export type PlaybackPartyRealtimeEvent =
  | { type: "party.snapshot"; party: PlaybackPartyDetail }
  | { type: "party.state"; sync: PlaybackPartySyncState; actorUserId: string }
  | {
      type: "party.participant";
      participants: PlaybackPartyParticipantPublic[];
    }
  | { type: "party.message"; message: PlaybackPartyMessagePublic }
  | {
      type: "party.ended";
      status: "ended" | "cancelled";
      reason?: string;
    };

export const createPlaybackPartySchema = z.object({
  clubId: z.string().uuid().optional(),
  clubReadId: z.string().uuid().optional(),
  clubOccurrenceId: z.string().uuid().optional(),
  mediaKind: z.enum(["video", "audio"]).default("video"),
  workSubjectType: z.enum(["movie", "tv_episode"]),
  workSubjectId: z.string().min(1).max(128),
  title: z.string().trim().min(1).max(200).optional(),
  scheduledStartAt: z.string().datetime().optional(),
  inviteUserIds: z.array(z.string().uuid()).max(200).optional(),
  inviteAllClubMembers: z.boolean().optional(),
});

export const updatePlaybackPartySchema = z.object({
  title: z.string().trim().min(1).max(200).optional(),
  scheduledStartAt: z.string().datetime().optional(),
});

export const playbackPartyRsvpSchema = z.object({
  rsvpStatus: z.enum(["going", "maybe", "declined"]),
});

export const playbackPartyControlSchema = z.object({
  action: z.enum(["play", "pause", "seek", "rate"]),
  positionSeconds: z.number().min(0).max(864000).optional(),
  playbackRate: z.number().min(0.25).max(4).optional(),
  expectedRevision: z.number().int().min(1).optional(),
});

export const playbackPartyMessageSchema = z.object({
  body: z.string().trim().min(1).max(1000),
});

export const playbackPartyTransferHostSchema = z.object({
  targetUserId: z.string().uuid(),
});
