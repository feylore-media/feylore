import { z } from "zod";
import {
  cosmeticsUpdateSchema,
  profileColorContrastError,
  type ProfileCosmetics,
} from "./profile-cosmetics.js";
export * from "./profile-cosmetics.js";

/**
 * Profile platform (first implementation pass).
 *
 * Dedicated profile domain alongside the canonical `users` record.
 * `users` remains canonical for username, displayName, bio, avatar, and
 * profileVisibility. `user_profiles` holds presentation-specific identity
 * (pronouns, banner, appearance, custom CSS, guestbook preference).
 *
 * Decisions recorded here to avoid silent architecture drift:
 * - Route: `/users/:username` is canonical going forward; `/u/:username`
 *   remains as a compatibility alias.
 * - `/settings/privacy` is authoritative for profileVisibility
 *   (`public` / `members` == "club only" / `private`). The account page
 *   control is a convenience mirror.
 * - Follows are a minimal idempotent graph (no feed/recommendations/
 *   notifications) to establish relationships for later features.
 */

export const PROFILE_PRONOUNS_MAX = 64;
export const PROFILE_LINK_LABEL_MAX = 60;
export const PROFILE_LINK_URL_MAX = 2048;
export const PROFILE_OBSESSION_MAX = 3;
export const PROFILE_OBSESSION_NOTE_MAX = 140;
export const PROFILE_ARTIFACT_CONFIG_MAX_BYTES = 8000;

export const profileArtifactSizes = ["small", "medium", "wide"] as const;
export type ProfileArtifactSize = (typeof profileArtifactSizes)[number];

export const profileArtifactTypes = [
  "obsessions",
  "favorites",
  "favorite-quote",
  "currently-reading",
  "currently-listening",
  "currently-watching",
  "recent-five-star",
  "favorite-person",
  "shelf",
  "shelf-preview",
  "club",
  "recent-activity",
  "journal-highlights",
  "featured-friends",
  "soundtrack",
  "custom-note",
  "stats",
  "yearly-wrapped-summary",
  "reading-challenge-bingo",
  "upcoming-calendar",
  "wishlist-picks",
] as const;
export type ProfileArtifactType = (typeof profileArtifactTypes)[number];

export function normalizeProfileArtifactType(
  value: string,
): ProfileArtifactType {
  if (value === "shelf-preview") return "shelf";
  if (value === "shelf") return "shelf";
  if (
    profileArtifactTypes.includes(
      value as (typeof profileArtifactTypes)[number],
    )
  ) {
    return value as ProfileArtifactType;
  }
  return "stats";
}

export function formatProfileDisplayIdentity(
  displayName: string | null | undefined,
  username: string,
  pronouns?: string | null,
): {
  primary: string;
  secondary?: string;
  username?: string;
} {
  const name = (displayName ?? "").trim();
  const bareUsername = username.trim().replace(/^@+/, "");
  const handle = `@${bareUsername}`;
  const sameIdentity = name.toLowerCase() === bareUsername.toLowerCase();

  if (sameIdentity) {
    return {
      primary: handle,
      secondary: pronouns?.trim() || undefined,
    };
  }

  return {
    primary: name || handle,
    username: handle,
    secondary: pronouns?.trim() || undefined,
  };
}

export const obsessionTargetTypes = [
  "work",
  "person",
  "series",
  "shelf",
  "club",
] as const;
export type ObsessionTargetType = (typeof obsessionTargetTypes)[number];

export const pronounsSchema = z
  .string()
  .max(PROFILE_PRONOUNS_MAX)
  .nullable()
  .optional();

export const profileUrlSchema = z
  .string()
  .min(1)
  .max(PROFILE_LINK_URL_MAX)
  .refine((value) => {
    try {
      const parsed = new URL(value);
      return parsed.protocol === "http:" || parsed.protocol === "https:";
    } catch {
      return false;
    }
  }, "Link must be an http(s) URL");

export const profileLinkInputSchema = z.object({
  label: z.string().min(1).max(PROFILE_LINK_LABEL_MAX),
  url: profileUrlSchema,
});

export const profileLinkReorderSchema = z.object({
  orderedIds: z.array(z.string().uuid()).min(1).max(50),
});

export const obsessionInputSchema = z.object({
  targetType: z.enum(obsessionTargetTypes),
  targetId: z.string().min(1).max(128),
  note: z.string().max(PROFILE_OBSESSION_NOTE_MAX).nullable().optional(),
});

export const obsessionReorderSchema = z.object({
  orderedIds: z.array(z.string().uuid()).min(1).max(PROFILE_OBSESSION_MAX),
});

export const profileArtifactConfigSchema = z
  .record(z.string(), z.unknown())
  .refine((value) => {
    try {
      return JSON.stringify(value).length <= PROFILE_ARTIFACT_CONFIG_MAX_BYTES;
    } catch {
      return false;
    }
  }, "Artifact config is too large");

export const PROFILE_ARTIFACT_ALLOWED_SIZES: Record<
  ProfileArtifactType,
  readonly ProfileArtifactSize[]
> = {
  obsessions: ["wide"],
  favorites: ["small", "medium"],
  "favorite-quote": ["small", "medium"],
  "currently-reading": ["medium", "wide"],
  "currently-listening": ["medium", "wide"],
  "currently-watching": ["medium", "wide"],
  "recent-five-star": ["small", "medium"],
  "favorite-person": ["small", "medium"],
  shelf: ["medium", "wide"],
  "shelf-preview": ["medium", "wide"],
  club: ["small", "medium"],
  "recent-activity": ["medium", "wide"],
  "journal-highlights": ["medium", "wide"],
  "featured-friends": ["small", "medium", "wide"],
  soundtrack: ["small", "medium"],
  "custom-note": ["small", "medium", "wide"],
  stats: ["small", "medium"],
  "yearly-wrapped-summary": ["medium", "wide"],
  "reading-challenge-bingo": ["medium", "wide"],
  "upcoming-calendar": ["medium", "wide"],
  "wishlist-picks": ["medium", "wide"],
};

export function isAllowedArtifactSize(
  artifactType: ProfileArtifactType,
  size: ProfileArtifactSize,
): boolean {
  const allowed =
    PROFILE_ARTIFACT_ALLOWED_SIZES[normalizeProfileArtifactType(artifactType)];
  return allowed.includes(size);
}

export const profileArtifactInputSchema = z
  .object({
    artifactType: z.enum(profileArtifactTypes),
    config: profileArtifactConfigSchema.default({}),
    size: z.enum(profileArtifactSizes).default("medium"),
    isVisible: z.boolean().default(true),
  })
  .superRefine((val, ctx) => {
    if (!isAllowedArtifactSize(val.artifactType, val.size)) {
      const allowed =
        PROFILE_ARTIFACT_ALLOWED_SIZES[
          normalizeProfileArtifactType(val.artifactType)
        ];
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["size"],
        message: `Size "${val.size}" is not allowed for ${val.artifactType} (allowed: ${allowed.join(", ")}).`,
      });
    }
  });

export const profileArtifactPatchSchema = z.object({
  config: profileArtifactConfigSchema.optional(),
  size: z.enum(profileArtifactSizes).optional(),
  isVisible: z.boolean().optional(),
  sortOrder: z.number().int().min(0).max(1000).optional(),
});

export const profileArtifactReorderSchema = z.object({
  orderedIds: z.array(z.string().uuid()).min(1).max(50),
});

const PROFILE_ACCENT_HEX_RE = /^#[0-9a-fA-F]{3}([0-9a-fA-F]{3})?$/;

const profileAccentSchema = z
  .string()
  .trim()
  .max(32)
  .nullable()
  .optional()
  .superRefine((val, ctx) => {
    if (val === undefined || val === null || val === "") return;
    if (!PROFILE_ACCENT_HEX_RE.test(val)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message:
          "Profile accent must be a valid hex color (for example #6b4f8a).",
      });
      return;
    }
    const err = profileColorContrastError(val);
    if (err) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: err,
      });
    }
  });

export const extendedProfileUpdateSchema = z.object({
  pronouns: pronounsSchema,
  bannerFileId: z.string().uuid().nullable().optional(),
  accent: profileAccentSchema,
  cardStyle: z.enum(["flat", "outlined", "soft"]).nullable().optional(),
  heroTreatment: z.enum(["banner", "minimal", "compact"]).nullable().optional(),
  surfaceTreatment: z
    .enum(["default", "paper", "contrast"])
    .nullable()
    .optional(),
  cosmetics: cosmeticsUpdateSchema.optional(),
});

export type ExtendedProfileUpdate = z.infer<typeof extendedProfileUpdateSchema>;

/** Known link providers recognized at presentation time only. */
export const PROFILE_LINK_PROVIDERS = [
  { key: "hardcover", label: "Hardcover", hosts: ["hardcover.app"] },
  { key: "goodreads", label: "Goodreads", hosts: ["goodreads.com"] },
  {
    key: "storygraph",
    label: "StoryGraph",
    hosts: ["thestorygraph.com", "storygraph.com"],
  },
  { key: "letterboxd", label: "Letterboxd", hosts: ["letterboxd.com"] },
  { key: "bluesky", label: "Bluesky", hosts: ["bsky.app"] },
  { key: "instagram", label: "Instagram", hosts: ["instagram.com"] },
  {
    key: "spotify",
    label: "Spotify",
    hosts: ["spotify.com", "open.spotify.com"],
  },
] as const;

export type ProfileLinkProviderKey =
  (typeof PROFILE_LINK_PROVIDERS)[number]["key"] | "generic";

export function recognizeProfileLinkProvider(url: string): {
  key: ProfileLinkProviderKey;
  label: string;
} {
  try {
    const host = new URL(url).hostname.toLowerCase().replace(/^www\./, "");
    for (const provider of PROFILE_LINK_PROVIDERS) {
      if (provider.hosts.some((h) => host === h || host.endsWith(`.${h}`))) {
        return { key: provider.key, label: provider.label };
      }
    }
  } catch {
    // fall through to generic
  }
  return { key: "generic", label: "Website" };
}

export interface ProfileLinkView {
  id: string;
  label: string;
  url: string;
  sortOrder: number;
  provider: ProfileLinkProviderKey;
  providerLabel: string;
}

export interface ProfileObsessionView {
  id: string;
  targetType: ObsessionTargetType;
  targetId: string;
  note: string | null;
  sortOrder: number;
  title: string;
  href: string | null;
  subtitle: string | null;
  restricted: boolean;
  /** Opaque file id for cover/portrait art; null when unavailable. */
  coverFileId: string | null;
  /** Which visual grammar to use: cover art, person portrait, or none. */
  imageKind: "cover" | "portrait" | "none";
}

/**
 * Media item shape used inside artifact `data` payloads (favorites,
 * five-star, shelf-preview, currently-reading). `coverFileId` is an opaque
 * file id served via the authorization-aware file endpoint; null renders
 * a typographic placeholder instead of artwork.
 */
export interface ProfileMediaItemView {
  subjectType: string;
  subjectId: string;
  title: string;
  href: string | null;
  coverFileId: string | null;
  subtitle?: string | null;
}

export interface ProfileReadingItemView {
  workType: string;
  workId: string;
  title: string;
  href: string | null;
  coverFileId: string | null;
  /** 0-100 reading progress, when the locator exposes progression. */
  progressPercent: number | null;
}

export interface ProfilePersonView {
  id: string | null;
  name: string;
  href: string | null;
  photoFileId: string | null;
  role: string | null;
}

export interface ProfileArtifactView {
  id: string;
  artifactType: ProfileArtifactType;
  config: Record<string, unknown>;
  sortOrder: number;
  size: ProfileArtifactSize;
  isVisible: boolean;
  data: Record<string, unknown> | null;
}

export interface ProfileFollowCounts {
  followers: number;
  following: number;
}

/**
 * Lightweight identity card for hover/focus previews.
 *
 * Deliberately small: identity only (who `@username` is), never contextual
 * activity (what they read, rated, or reviewed belongs to the activity
 * event or media detail treatment). `bio` is truncated server-side.
 * `userId` is included so clients can key caches without parsing URLs.
 */
export interface ProfileCardView {
  userId: string;
  displayName: string;
  discriminator: string;
  profileHandle: string;
  avatarUrl?: string;
  pronouns: string | null;
  bio: string | null;
  followerCount: number;
  viewerIsFollowing: boolean;
  /** Normalized display-name cosmetics for the card's identity. */
  cosmetics?: ProfileCosmetics | null;
}

export interface ProfileRelationshipView {
  isFollowing: boolean;
  isFollower: boolean;
  isFriend: boolean;
  isMuted: boolean;
  isBlockedByViewer: boolean;
  hasBlockedViewer: boolean;
}

export interface ProfileFederationView {
  instanceEnabled: boolean;
  userEnabled: boolean;
}

export interface ProfileSharedInterestsView {
  commonFavorites: ProfileMediaItemView[];
  sharedClubs: Array<{ id: string; name: string; visibility: string }>;
  sharedDomains: string[];
}

export interface ProfileMediaPreferencesView {
  topDomains: Array<{ domain: string; count: number }>;
}

export interface ViewerProfileView {
  id: string;
  displayName: string;
  discriminator: string;
  profileHandle: string;
  pronouns: string | null;
  bio: string | null;
  avatarUrl?: string;
  bannerUrl?: string;
  profileVisibility: "app" | "followers" | "private";
  isOwner: boolean;
  isFollowing: boolean;
  relationship?: ProfileRelationshipView;
  federation?: ProfileFederationView;
  sharedInterests?: ProfileSharedInterestsView;
  mediaPreferences?: ProfileMediaPreferencesView | null;
  counts: ProfileFollowCounts;
  links: ProfileLinkView[];
  obsessions: ProfileObsessionView[];
  artifacts: ProfileArtifactView[];
  appearance: {
    accent: string | null;
    cardStyle: string | null;
    heroTreatment: string | null;
    surfaceTreatment: string | null;
    cosmetics: ProfileCosmetics;
  };
  /** ISO timestamp of account creation; used for sparse-profile empty states. */
  memberSince: string | null;
  goals: ProfileGoalView[];
  /** Recent earned achievements; empty when the module is disabled. */
  recentAchievements: ProfileAchievementView[];
}

export interface ProfileGoalView {
  id: string;
  title: string;
  description: string | null;
  visibility: "private" | "followers" | "app";
  target: number;
  current: number;
  percentage: number;
  completed: boolean;
  startsAt: string | null;
  endsAt: string | null;
  presentation: string;
}

/** Recent earned achievements (source-visibility filtered for the viewer). */
export interface ProfileAchievementView {
  /** Grant id. */
  id: string;
  definitionId: string;
  definitionKey: string;
  name: string;
  description: string | null;
  icon: string | null;
  sourceType: string;
  sourceLabel: string | null;
  earnedAt: string;
}
