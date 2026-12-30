import type { ProfileCosmetics } from "./profile-cosmetics.js";
import { USERNAME_MAX, USERNAME_MIN } from "./username.js";

export type MentionSourceType =
  | "club_topic"
  | "club_post"
  | "universe_contribution"
  | "playback_party_message"
  | "journal"
  | "social";

export type MentionContextType =
  | "club"
  | "universe"
  | "playback_party"
  | "journal"
  | "social";

export interface ResolvedMention {
  id: string;
  userId: string;
  username: string;
  displayName: string;
  rawHandle: string;
  startOffset: number;
  endOffset: number;
  cosmetics?: ProfileCosmetics | null;
  remoteInstance?: string | null;
}

export interface MentionCandidate {
  userId: string;
  username: string;
  displayName: string;
  avatarUrl: string | null;
  cosmetics?: ProfileCosmetics | null;
}

export interface ParsedMentionOccurrence {
  rawHandle: string;
  username: string;
  remoteInstance: string | null;
  startOffset: number;
  endOffset: number;
}

const LOCAL_PART_RE = new RegExp(
  `^(?:[a-z0-9][a-z0-9._-]{0,${USERNAME_MAX - 2}}[a-z0-9]|[a-z0-9]{1,${USERNAME_MIN}})$`,
  "i",
);

const REMOTE_DOMAIN_RE =
  /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/i;

const MENTION_SCAN_RE =
  /(^|[^\p{L}\p{N}_])@([a-z0-9][a-z0-9._-]{0,30}[a-z0-9]|[a-z0-9]{1,2})(?:@([a-z0-9.-]+\.[a-z]{2,}))?/giu;

/**
 * Scans Unicode text for `@username` and `@username@instance.domain` mention
 * occurrences, recording exact UTF-16 code unit offsets. Email addresses
 * (where `@` is preceded by a letter/digit/underscore) are ignored.
 */
export function parseMentionOccurrences(
  text: string,
): ParsedMentionOccurrence[] {
  if (!text) return [];
  const occurrences: ParsedMentionOccurrence[] = [];
  MENTION_SCAN_RE.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = MENTION_SCAN_RE.exec(text)) !== null) {
    const prefix = match[1] ?? "";
    const rawUser = match[2];
    const rawRemote = match[3] ?? null;
    if (!rawUser || !LOCAL_PART_RE.test(rawUser)) continue;
    if (rawRemote && !REMOTE_DOMAIN_RE.test(rawRemote)) continue;
    const startOffset = match.index + prefix.length;
    const rawHandle = rawRemote ? `@${rawUser}@${rawRemote}` : `@${rawUser}`;
    const endOffset = startOffset + rawHandle.length;
    occurrences.push({
      rawHandle,
      username: rawUser.toLowerCase(),
      remoteInstance: rawRemote ? rawRemote.toLowerCase() : null,
      startOffset,
      endOffset,
    });
  }
  return occurrences;
}
