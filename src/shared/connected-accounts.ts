import { z } from "zod";

export const SYNC_DIRECTIONS = [
  "disabled",
  "import_only",
  "export_only",
  "two_way",
] as const;

export type SyncDirection = (typeof SYNC_DIRECTIONS)[number];

export const SYNC_CATEGORIES = [
  "history",
  "progress",
  "ratings",
  "reviews",
  "watchlist",
  "collections",
  "scrobble",
  "now_playing",
] as const;

export type SyncCategory = (typeof SYNC_CATEGORIES)[number];

export const PERSONAL_INTEGRATION_PROVIDERS = [
  "trakt",
  "tmdb",
  "hardcover",
  "simkl",
  "anilist",
  "mal",
  "lastfm",
  "listenbrainz",
] as const;

export type PersonalIntegrationProviderKey =
  (typeof PERSONAL_INTEGRATION_PROVIDERS)[number];

export const syncPreferencesSchema = z.object({
  history: z.enum(SYNC_DIRECTIONS).default("disabled"),
  progress: z.enum(SYNC_DIRECTIONS).default("disabled"),
  ratings: z.enum(SYNC_DIRECTIONS).default("disabled"),
  reviews: z.enum(SYNC_DIRECTIONS).default("disabled"),
  watchlist: z.enum(SYNC_DIRECTIONS).default("disabled"),
  collections: z.enum(SYNC_DIRECTIONS).default("disabled"),
  scrobble: z.enum(SYNC_DIRECTIONS).default("disabled"),
  now_playing: z.enum(SYNC_DIRECTIONS).default("disabled"),
});

export type SyncPreferences = z.infer<typeof syncPreferencesSchema>;

/**
 * Connecting a personal account NEVER auto-enables any sync category.
 * Every category starts disabled until the user explicitly opts in.
 */
export const DEFAULT_SYNC_PREFERENCES: SyncPreferences = {
  history: "disabled",
  progress: "disabled",
  ratings: "disabled",
  reviews: "disabled",
  watchlist: "disabled",
  collections: "disabled",
  scrobble: "disabled",
  now_playing: "disabled",
};

export const connectPersonalAccountSchema = z.object({
  providerKey: z.enum(PERSONAL_INTEGRATION_PROVIDERS),
  accessToken: z.string().trim().min(1).max(4096),
  refreshToken: z.string().trim().max(4096).optional(),
  externalAccountId: z.string().trim().max(200).optional(),
  externalUsername: z.string().trim().max(200).optional(),
  syncPreferences: syncPreferencesSchema.partial().optional(),
  socialPublishEnabled: z.boolean().default(false),
});

export const updatePersonalAccountPrefsSchema = z.object({
  syncPreferences: syncPreferencesSchema.partial().optional(),
  socialPublishEnabled: z.boolean().optional(),
  status: z.enum(["active", "paused"]).optional(),
});

export const instanceIntegrationAvailabilitySchema = z.object({
  enabledProviders: z.array(z.enum(PERSONAL_INTEGRATION_PROVIDERS)),
});

export interface ConnectedAccountPublic {
  id: string;
  providerKey: PersonalIntegrationProviderKey;
  externalAccountId: string | null;
  externalUsername: string | null;
  syncPreferences: SyncPreferences;
  socialPublishEnabled: boolean;
  status: "active" | "paused" | "revoked" | "error";
  instanceEnabled: boolean;
  lastSyncedAt: string | null;
  lastError: string | null;
  createdAt: string;
  updatedAt: string;
}

export const CONNECTED_ACCOUNTS_AVAILABILITY_KEY =
  "connected_accounts.availability.v1";
