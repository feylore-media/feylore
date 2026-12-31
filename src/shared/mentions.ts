import type { ProfileCosmetics } from "./profile-cosmetics.js";

export type MentionSourceType =
  | "club_topic"
  | "club_post"
  | "universe_contribution"
  | "playback_party_message"
  | "conversation_message"
  | "social_comment"
  | "journal"
  | "social";

export type MentionContextType =
  | "club"
  | "universe"
  | "playback_party"
  | "conversation"
  | "comment"
  | "journal"
  | "social";

export interface ResolvedMention {
  id: string;
  userId: string;
  displayName: string;
  discriminator?: string | null;
  profileHandle?: string | null;
  avatarUrl?: string | null;
  rawHandle: string;
  startOffset: number;
  endOffset: number;
  cosmetics?: ProfileCosmetics | null;
  remoteInstance?: string | null;
}

export interface MentionCandidate {
  userId: string;
  displayName: string;
  discriminator: string;
  profileHandle: string;
  avatarUrl: string | null;
  pronouns?: string | null;
  cosmetics?: ProfileCosmetics | null;
  contextHint?: string | null;
}

export interface ParsedMentionOccurrence {
  rawHandle: string;
  mentionedUserId: string;
  remoteInstance: string | null;
  startOffset: number;
  endOffset: number;
}

/**
 * Canonical immutable mention token syntax inserted by the autocomplete editor:
 * `@{user:<uuid>}` (or `@{user:<uuid>@<domain>}` for future federated mentions).
 *
 * Plain un-selected `@DisplayName` text is intentionally NOT matched, so
 * ambiguous plain text can never notify arbitrary users.
 */
const CANONICAL_MENTION_TOKEN_RE =
  /@\{user:([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})(?:@([a-z0-9.-]+\.[a-z]{2,}))?\}/gi;

export function formatMentionToken(
  userId: string,
  remoteInstance?: string | null,
): string {
  return remoteInstance
    ? `@{user:${userId}@${remoteInstance.toLowerCase()}}`
    : `@{user:${userId}}`;
}

/**
 * Scans text for canonical immutable `@{user:<uuid>}` mention tokens and
 * records exact UTF-16 code unit offsets.
 */
export function parseMentionOccurrences(
  text: string,
): ParsedMentionOccurrence[] {
  if (!text) return [];
  const occurrences: ParsedMentionOccurrence[] = [];
  CANONICAL_MENTION_TOKEN_RE.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = CANONICAL_MENTION_TOKEN_RE.exec(text)) !== null) {
    const userId = match[1];
    const remoteInstance = match[2] ? match[2].toLowerCase() : null;
    if (!userId) continue;
    const startOffset = match.index;
    const rawHandle = match[0];
    const endOffset = startOffset + rawHandle.length;
    occurrences.push({
      rawHandle,
      mentionedUserId: userId.toLowerCase(),
      remoteInstance,
      startOffset,
      endOffset,
    });
  }
  return occurrences;
}
