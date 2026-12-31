import type { ProfileCosmetics } from "./profile-cosmetics.js";

export const DISPLAY_NAME_MIN = 1;
export const DISPLAY_NAME_MAX = 64;
export const DISCRIMINATOR_RE = /^[0-9]{4}$/;
export const PROFILE_HANDLE_RE = /^[a-z0-9][a-z0-9-]{0,69}$/;

export const RESERVED_PROFILE_SLUGS = new Set([
  "admin",
  "api",
  "auth",
  "books",
  "comics",
  "audiobooks",
  "podcasts",
  "music",
  "movies",
  "tv",
  "channels",
  "clubs",
  "shelves",
  "universes",
  "goals",
  "challenges",
  "journal",
  "calendar",
  "people",
  "search",
  "social",
  "settings",
  "notifications",
  "activity",
  "downloads",
  "stats",
  "login",
  "logout",
  "setup",
  "me",
  "u",
  "users",
  "profiles",
  "discover",
  "friends",
  "messages",
  "recommendations",
  "invitations",
  "system",
  "deleted",
  "unknown",
]);

/**
 * Normalize a user-supplied display name:
 * - NFC Unicode normalization
 * - Strips ASCII control chars and Unicode bidi-override characters
 * - Collapses consecutive whitespace to single spaces and trims
 */
export function normalizeDisplayName(raw: string): string {
  const cleaned = raw
    .normalize("NFC")
    .replace(
      // eslint-disable-next-line no-control-regex
      /[\u0000-\u001F\u007F-\u009F\u200E\u200F\u202A-\u202E\u2066-\u2069]/g,
      "",
    )
    .replace(/\s+/g, " ")
    .trim();
  return cleaned;
}

export function foldDisplayName(displayName: string): string {
  return normalizeDisplayName(displayName).toLocaleLowerCase("en");
}

export function validateDisplayName(raw: string): {
  ok: boolean;
  normalized: string;
  error?: string;
} {
  const normalized = normalizeDisplayName(raw);
  if (normalized.length < DISPLAY_NAME_MIN) {
    return { ok: false, normalized, error: "Display name is required" };
  }
  if ([...normalized].length > DISPLAY_NAME_MAX) {
    return {
      ok: false,
      normalized,
      error: `Display name must be at most ${DISPLAY_NAME_MAX} characters`,
    };
  }
  return { ok: true, normalized };
}

/**
 * Derive a deterministic URL-safe base slug from a display name.
 * Used as the candidate `profile_handle` (before collision disambiguation).
 */
export function deriveProfileBaseSlug(displayName: string): string {
  const ascii = normalizeDisplayName(displayName)
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48)
    .replace(/-+$/g, "");

  const base = ascii || "member";
  return RESERVED_PROFILE_SLUGS.has(base) ? `${base}-u` : base;
}

/** Minimal account-identity shape shared by universal identity primitives. */
export interface UserIdentityLike {
  id: string;
  displayName: string;
  discriminator?: string | null;
  profileHandle?: string | null;
  avatarUrl?: string | null;
  pronouns?: string | null;
  cosmetics?: ProfileCosmetics | null;
  remoteInstance?: string | null;
}

export function formatDisplayTag(
  displayName: string,
  discriminator?: string | null,
): string {
  const name = normalizeDisplayName(displayName) || "Member";
  if (discriminator && DISCRIMINATOR_RE.test(discriminator)) {
    return `${name}#${discriminator}`;
  }
  return name;
}

export function formatRemoteIdentity(
  displayName: string,
  domain: string,
): string {
  const name = normalizeDisplayName(displayName) || "Member";
  const host = domain.trim().toLowerCase();
  return host ? `${name} @ ${host}` : name;
}

/** Canonical human-readable profile URL: `/u/displayname` or `/u/displayname-4821`. */
export function userProfilePath(profileHandleOrUserId: string): string {
  const segment = profileHandleOrUserId.trim();
  return `/u/${encodeURIComponent(segment)}`;
}

export function userStatsPath(
  profileHandleOrUserId: string,
  domain?: string,
): string {
  const base = `${userProfilePath(profileHandleOrUserId)}/stats`;
  return domain ? `${base}/${encodeURIComponent(domain)}` : base;
}

export function userAvatarUrl(
  userId: string,
  avatarFileId?: string | null,
): string {
  const base = `/api/v1/users/${encodeURIComponent(userId)}/avatar`;
  return avatarFileId ? `${base}?v=${encodeURIComponent(avatarFileId)}` : base;
}

export function userBannerUrl(
  userId: string,
  bannerFileId?: string | null,
): string {
  const base = `/api/v1/users/${encodeURIComponent(userId)}/banner`;
  return bannerFileId ? `${base}?v=${encodeURIComponent(bannerFileId)}` : base;
}

export function isNavigableUserIdentity(
  user: Partial<UserIdentityLike> | null | undefined,
): user is UserIdentityLike {
  if (!user) return false;
  return Boolean(
    typeof user.id === "string" &&
    user.id.trim().length > 0 &&
    typeof user.displayName === "string" &&
    user.displayName.trim().length > 0,
  );
}

export function identityDisplayName(user: UserIdentityLike): string {
  const display = normalizeDisplayName(user.displayName);
  return display || "Member";
}

export const PROFILE_CARD_BIO_MAX = 140;

export function truncateProfileCardBio(
  bio: string | null | undefined,
  max = PROFILE_CARD_BIO_MAX,
): string | null {
  if (!bio) return null;
  const trimmed = bio.trim();
  if (!trimmed) return null;
  if (trimmed.length <= max) return trimmed;
  return `${trimmed.slice(0, max - 1).trimEnd()}.`;
}
