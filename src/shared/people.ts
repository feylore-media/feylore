import { z } from "zod";
import {
  PEOPLE_MEDIA_FILTERS,
  ROLE_CATEGORIES,
  VIDEO_CREDIT_GROUPS,
} from "./people-roles.js";
import type { DatePrecision, EventStatus } from "./upcoming.js";

export const PEOPLE_ENTITY_TYPES = ["person", "group", "organization"] as const;
export type PeopleEntityType = (typeof PEOPLE_ENTITY_TYPES)[number];

export const PERSON_LINK_KINDS = [
  "website",
  "wikipedia",
  "imdb",
  "instagram",
  "bluesky",
  "mastodon",
  "youtube",
  "substack",
  "rss",
  "eventbrite",
  "ticketmaster",
  "bandsintown",
  "songkick",
  "musicbrainz",
  "openlibrary",
  "hardcover",
  "goodreads",
  "tmdb",
  "discogs",
  "comicvine",
  "facebook",
  "x",
  "social",
  "other",
] as const;
export type PersonLinkKind = (typeof PERSON_LINK_KINDS)[number];

export const PEOPLE_SCOPES = [
  "favorites",
  "following",
  "all",
  "upcoming",
] as const;
export type PeopleScope = (typeof PEOPLE_SCOPES)[number];

export const PEOPLE_SORTS = [
  "az",
  "za",
  "most_works",
  "most_consumed",
  "recently_added",
  "upcoming_release",
  "upcoming_event",
  "recent_activity",
  "recently_favorited",
] as const;
export type PeopleSort = (typeof PEOPLE_SORTS)[number];

export const PEOPLE_LIBRARY_RELATIONSHIPS = [
  "owned",
  "consumed",
  "wishlisted",
  "credited",
] as const;
export type PeopleLibraryRelationship =
  (typeof PEOPLE_LIBRARY_RELATIONSHIPS)[number];

export const PEOPLE_ACTIVITY_FILTERS = [
  "upcoming_releases",
  "upcoming_events",
  "recent_releases",
] as const;
export type PeopleActivityFilter = (typeof PEOPLE_ACTIVITY_FILTERS)[number];

export const PEOPLE_METADATA_FILTERS = [
  "missing_photo",
  "missing_bio",
  "unresolved_identity",
] as const;
export type PeopleMetadataFilter = (typeof PEOPLE_METADATA_FILTERS)[number];

const csvList = <T extends readonly [string, ...string[]]>(allowed: T) =>
  z
    .union([z.string(), z.array(z.string())])
    .optional()
    .transform((val) => {
      if (!val) return undefined;
      const raw = Array.isArray(val) ? val : val.split(",");
      const filtered = raw
        .map((s) => s.trim())
        .filter((s): s is T[number] =>
          (allowed as readonly string[]).includes(s),
        );
      return filtered.length > 0 ? filtered : undefined;
    });

export const peopleListQuerySchema = z.object({
  page: z.coerce.number().min(1).default(1),
  size: z.coerce.number().min(1).max(100).default(42),
  scope: z.enum(PEOPLE_SCOPES).default("all"),
  sort: z.enum(PEOPLE_SORTS).default("az"),
  letter: z.string().length(1).optional(),
  q: z.string().trim().max(200).optional(),
  entityType: z.enum(PEOPLE_ENTITY_TYPES).optional(),
  media: csvList(PEOPLE_MEDIA_FILTERS),
  roles: csvList(ROLE_CATEGORIES),
  includeGroups: csvList(VIDEO_CREDIT_GROUPS),
  excludeGroups: csvList(VIDEO_CREDIT_GROUPS),
  relationship: z.enum(PEOPLE_LIBRARY_RELATIONSHIPS).optional(),
  activity: z.enum(PEOPLE_ACTIVITY_FILTERS).optional(),
  metadata: z.enum(PEOPLE_METADATA_FILTERS).optional(),
});

export type PeopleListQuery = Partial<z.infer<typeof peopleListQuerySchema>> & {
  page: number;
  size: number;
  sort: PeopleSort;
};

export const PEOPLE_DIRECTORY_PREFERENCES_KEY = "peopleDirectory";

export const peopleDirectoryPreferencesSchema = z.object({
  scope: z.enum(PEOPLE_SCOPES).default("favorites"),
  view: z.enum(["grid", "list"]).default("grid"),
  sort: z.enum(PEOPLE_SORTS).default("az"),
  media: z.array(z.enum(PEOPLE_MEDIA_FILTERS)).default([]),
  roles: z.array(z.enum(ROLE_CATEGORIES)).default([]),
  excludeGroups: z.array(z.enum(VIDEO_CREDIT_GROUPS)).default([]),
});

export type PeopleDirectoryPreferences = z.infer<
  typeof peopleDirectoryPreferencesSchema
>;

export const personFollowPreferencesSchema = z.object({
  tracked: z.boolean().optional(),
  mediaDomains: z.array(z.enum(PEOPLE_MEDIA_FILTERS)).nullable().optional(),
  roleCategories: z.array(z.enum(ROLE_CATEGORIES)).nullable().optional(),
  showInCalendar: z.boolean().optional(),
  notifyReleases: z.boolean().optional(),
  notifyEvents: z.boolean().optional(),
});

export type PersonFollowPreferences = z.infer<
  typeof personFollowPreferencesSchema
>;

export interface PeopleEntityCard {
  id: string;
  slug: string;
  name: string;
  entityType: PeopleEntityType;
  photoFileId: string | null;
  roleLabels: string[];
  creditCounts?: Record<string, number>;
  accessibleWorksCount?: number;
  favorite?: boolean;
  tracked?: boolean;
  nextWork: {
    title: string;
    date: string;
    targetType: string;
    slug: string | null;
    isExternal?: boolean;
    datePrecision?: DatePrecision;
  } | null;
}

export interface PeopleEntitySummary {
  id: string;
  slug: string;
  name: string;
  entityType: PeopleEntityType;
  photoFileId: string | null;
}

export interface PersonActivityItemDto {
  id: string;
  kind: "external_release" | "activity";
  activityType: string;
  mediaDomain: string | null;
  title: string;
  summary: string | null;
  url: string | null;
  location: string | null;
  sourceKey: string;
  sourceLabel: string | null;
  datePrecision: DatePrecision;
  releaseDate: string | null;
  releaseBucket: string | null;
  releaseWindowLabel: string | null;
  startsAt: string | null;
  endsAt: string | null;
  status: EventStatus | "postponed" | "cancelled" | "completed";
  publishedAt: string | null;
  verifiedAt: string | null;
  linkedWorkType: string | null;
  linkedWorkId: string | null;
  linkedWorkSlug: string | null;
  addedToCalendar?: boolean;
  wishlisted?: boolean;
  dismissed?: boolean;
}

export interface PersonActivitySourceDto {
  id: string;
  sourceKind: string;
  label: string | null;
  url: string;
  feedUrl: string | null;
  enabled: boolean;
  lastCheckedAt: string | null;
  lastSucceededAt: string | null;
  lastError: string | null;
}

export interface PersonEnrichmentSummaryDto {
  status: "fresh" | "refreshing" | "stale" | "error" | "idle";
  lastCheckedAt: string | null;
  lastError: string | null;
}

export interface PeopleEntityProfile {
  id: string;
  slug: string;
  entityType: PeopleEntityType;
  name: string;
  sortName: string;
  alternateNames: string[];
  bio: string | null;
  pronouns: string | null;
  personalUrl: string | null;
  birthDate: string | null;
  deathDate: string | null;
  birthPlace: string | null;
  deathPlace: string | null;
  photoFileId: string | null;
  creditCounts: Record<string, number>;
  consumedCount?: number;
  links: PersonLink[];
  credits: PeopleCreditItem[];
  relationships: PeopleRelationshipItem[];
  upcoming?: PersonActivityItemDto[];
  recentActivity?: PersonActivityItemDto[];
  enrichment?: PersonEnrichmentSummaryDto;
  favorite?: boolean;
  tracked?: boolean;
  followPreferences?: {
    mediaDomains: string[] | null;
    roleCategories: string[] | null;
    showInCalendar: boolean;
    notifyReleases: boolean;
    notifyEvents: boolean;
  };
}

export interface PersonLink {
  id: string;
  kind: PersonLinkKind;
  label: string | null;
  url: string;
  sortOrder: number;
  sourceLabel?: string | null;
}

export interface PeopleCreditItem {
  id: string;
  targetType: string;
  targetId: string;
  targetSlug: string | null;
  targetTitle: string;
  targetCoverFileId: string | null;
  role: string;
  roleCategory?: string | null;
  creditGroup?: string | null;
  department?: string | null;
  isPrincipal?: boolean;
  character: string | null;
  sortOrder: number;
  releaseDate: string | null;
  seriesName: string | null;
  seriesPosition: number | null;
}

export interface PeopleRelationshipItem {
  relatedPeopleId: string;
  relatedName: string;
  relatedSlug: string;
  relatedEntityType: PeopleEntityType;
  relatedPhotoFileId: string | null;
  relationshipType: string;
  sortOrder: number;
}

export interface PeoplePaginatedResponse {
  items: PeopleEntityCard[];
  pagination: {
    page: number;
    size: number;
    total: number;
    totalPages: number;
  };
  availableLetters: string[];
}
