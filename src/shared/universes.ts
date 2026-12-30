import { z } from "zod";
import { WORK_SUBJECT_TYPES } from "./subject.js";
import { portableOrderDocumentSchema } from "./orders.js";
import { shelfMembershipExpressionSchema } from "./shelf-expression.js";
import { shelfSortLevelsSchema } from "./shelf-sort.js";
import { ACTIVE_SHELF_SCOPE_IDS } from "./shelf-scopes.js";

export const UNIVERSE_TABS = [
  "overview",
  "collection",
  "orders",
  "world",
  "community",
] as const;

export const universeTabSchema = z.enum(UNIVERSE_TABS);
export type UniverseTab = z.infer<typeof universeTabSchema>;

export const UNIVERSE_OVERVIEW_SECTION_TYPES = [
  "continue",
  "featured_media",
  "featured_shelves",
  "thematic_rows",
  "recommended_orders",
  "world_maps",
  "lore_resources",
  "soundtracks",
  "upcoming_releases",
  "community_highlights",
] as const;

export const universeOverviewSectionTypeSchema = z.enum(
  UNIVERSE_OVERVIEW_SECTION_TYPES,
);
export type UniverseOverviewSectionType = z.infer<
  typeof universeOverviewSectionTypeSchema
>;

export const UNIVERSE_CARD_ASPECTS = [
  "auto",
  "portrait",
  "landscape",
  "square",
] as const;
export const universeCardAspectSchema = z.enum(UNIVERSE_CARD_ASPECTS);
export type UniverseCardAspect = z.infer<typeof universeCardAspectSchema>;

export const UNIVERSE_SECTION_STYLES = ["row", "grid", "spotlight"] as const;
export const universeSectionStyleSchema = z.enum(UNIVERSE_SECTION_STYLES);
export type UniverseSectionStyle = z.infer<typeof universeSectionStyleSchema>;

export const universeOverviewSectionConfigSchema = z
  .object({
    id: z.string().trim().min(1).max(80),
    type: universeOverviewSectionTypeSchema,
    title: z.string().trim().min(1).max(160).optional(),
    enabled: z.boolean().default(true),
    cardAspect: universeCardAspectSchema.default("auto"),
    style: universeSectionStyleSchema.default("row"),
    shelfId: z.string().uuid().optional(),
    maxItems: z.number().int().min(1).max(24).default(12),
  })
  .strict();

export type UniverseOverviewSectionConfig = z.infer<
  typeof universeOverviewSectionConfigSchema
>;

export const universeNavigationTabConfigSchema = z
  .object({
    tab: universeTabSchema,
    visibility: z.enum(["auto", "always", "hidden"]).default("auto"),
  })
  .strict();

export type UniverseNavigationTabConfig = z.infer<
  typeof universeNavigationTabConfigSchema
>;

export const universeNavigationConfigSchema = z
  .object({
    tabs: z.array(universeNavigationTabConfigSchema).max(10).default([]),
  })
  .strict();

export type UniverseNavigationConfig = z.infer<
  typeof universeNavigationConfigSchema
>;

export const universeOverviewConfigSchema = z
  .object({
    sections: z.array(universeOverviewSectionConfigSchema).max(24).default([]),
    heroStyle: z.enum(["cinematic", "compact"]).default("cinematic"),
  })
  .strict();

export type UniverseOverviewConfig = z.infer<
  typeof universeOverviewConfigSchema
>;

export const universeFeaturedItemSchema = z
  .object({
    subjectType: z.enum(WORK_SUBJECT_TYPES),
    subjectId: z.string().min(1).max(300),
    caption: z.string().trim().max(300).optional(),
    aspectRatio: universeCardAspectSchema.default("auto"),
  })
  .strict();

export type UniverseFeaturedItem = z.infer<typeof universeFeaturedItemSchema>;

export const safeHttpUrlSchema = z
  .string()
  .trim()
  .url()
  .max(2048)
  .refine(
    (value) => {
      try {
        const parsed = new URL(value);
        return parsed.protocol === "https:" || parsed.protocol === "http:";
      } catch {
        return false;
      }
    },
    { message: "Only HTTP and HTTPS URLs are allowed" },
  );

export const universePlaylistRefSchema = z.discriminatedUnion("kind", [
  z
    .object({
      kind: z.literal("local"),
      playlistId: z.string().uuid(),
      label: z.string().trim().max(160).optional(),
      description: z.string().trim().max(500).optional(),
    })
    .strict(),
  z
    .object({
      kind: z.literal("external"),
      name: z.string().trim().min(1).max(160),
      url: safeHttpUrlSchema,
      description: z.string().trim().max(500).optional(),
      sourceName: z.string().trim().max(120).optional(),
    })
    .strict(),
]);

export type UniversePlaylistRef = z.infer<typeof universePlaylistRefSchema>;

export const portableUniverseIdSchema = z
  .string()
  .trim()
  .min(1)
  .max(200)
  .regex(/^[a-z0-9][a-z0-9._-]*$/);

export const accentColorSchema = z
  .string()
  .trim()
  .regex(/^#[0-9A-Fa-f]{6}$/, "Accent color must be a 6-digit hex color");

export const updateUniverseProfileSchema = z
  .object({
    portableId: portableUniverseIdSchema.nullable().optional(),
    tagline: z.string().trim().max(240).nullable().optional(),
    alternateNames: z
      .array(z.string().trim().min(1).max(160))
      .max(20)
      .optional(),
    accentColor: accentColorSchema.nullable().optional(),
    defaultTab: universeTabSchema.optional(),
    defaultOrderId: z.string().uuid().nullable().optional(),
    navigationConfig: universeNavigationConfigSchema.optional(),
    overviewConfig: universeOverviewConfigSchema.optional(),
    featuredItems: z.array(universeFeaturedItemSchema).max(24).optional(),
    featuredShelfIds: z.array(z.string().uuid()).max(24).optional(),
    featuredPlaylists: z.array(universePlaylistRefSchema).max(24).optional(),
  })
  .strict();

export type UpdateUniverseProfileInput = z.infer<
  typeof updateUniverseProfileSchema
>;

export const UNIVERSE_MAP_TYPES = [
  "world",
  "regional",
  "city",
  "star_chart",
  "schematic",
  "other",
] as const;

export const universeMapTypeSchema = z.enum(UNIVERSE_MAP_TYPES);
export type UniverseMapType = z.infer<typeof universeMapTypeSchema>;

export const createUniverseMapSchema = z
  .object({
    name: z.string().trim().min(1).max(200),
    description: z.string().trim().max(4000).nullable().optional(),
    mapType: universeMapTypeSchema.default("world"),
    region: z.string().trim().max(200).nullable().optional(),
    continuity: z.string().trim().max(200).nullable().optional(),
    sourceUrl: safeHttpUrlSchema.nullable().optional(),
    attribution: z.string().trim().max(400).nullable().optional(),
    spoilerNote: z.string().trim().max(400).nullable().optional(),
    isFeatured: z.boolean().default(false),
    sortOrder: z.number().int().min(0).max(10000).default(0),
    remoteImageUrl: safeHttpUrlSchema.optional(),
    approveRemoteDownload: z.boolean().optional(),
  })
  .strict();

export const updateUniverseMapSchema = createUniverseMapSchema
  .partial()
  .strict();

export const UNIVERSE_RESOURCE_TYPES = [
  "official",
  "wiki",
  "lore",
  "guide",
  "companion",
  "soundtrack",
  "other",
] as const;

export const universeResourceTypeSchema = z.enum(UNIVERSE_RESOURCE_TYPES);
export type UniverseResourceType = z.infer<typeof universeResourceTypeSchema>;

export const createUniverseResourceSchema = z
  .object({
    name: z.string().trim().min(1).max(200),
    description: z.string().trim().max(2000).nullable().optional(),
    resourceType: universeResourceTypeSchema.default("wiki"),
    url: safeHttpUrlSchema,
    attribution: z.string().trim().max(400).nullable().optional(),
    isFeatured: z.boolean().default(false),
    sortOrder: z.number().int().min(0).max(10000).default(0),
  })
  .strict();

export const updateUniverseResourceSchema = createUniverseResourceSchema
  .partial()
  .strict();

export const UNIVERSE_CONTRIBUTION_KINDS = [
  "recommendation",
  "suggested_addition",
  "quote",
  "highlight",
  "bookmark",
  "video_moment",
] as const;

export const universeContributionKindSchema = z.enum(
  UNIVERSE_CONTRIBUTION_KINDS,
);
export type UniverseContributionKind = z.infer<
  typeof universeContributionKindSchema
>;

export const createUniverseContributionSchema = z
  .object({
    kind: universeContributionKindSchema,
    title: z.string().trim().max(200).nullable().optional(),
    body: z.string().trim().min(1).max(4000),
    subjectType: z.enum(WORK_SUBJECT_TYPES).nullable().optional(),
    subjectId: z.string().min(1).max(300).nullable().optional(),
    externalTitle: z.string().trim().max(300).nullable().optional(),
    externalUrl: safeHttpUrlSchema.nullable().optional(),
    locatorLabel: z.string().trim().max(200).nullable().optional(),
    spoilerSubjectType: z.enum(WORK_SUBJECT_TYPES).nullable().optional(),
    spoilerSubjectId: z.string().min(1).max(300).nullable().optional(),
    spoilerWarning: z.string().trim().max(300).nullable().optional(),
  })
  .strict();

export const updateUniverseContributionSchema = z
  .object({
    title: z.string().trim().max(200).nullable().optional(),
    body: z.string().trim().min(1).max(4000).optional(),
    locatorLabel: z.string().trim().max(200).nullable().optional(),
    spoilerWarning: z.string().trim().max(300).nullable().optional(),
    isFeatured: z.boolean().optional(),
  })
  .strict();

// --- Portable Universe YAML v1 ---

export const portableSubShelfSchema = z
  .object({
    id: portableUniverseIdSchema,
    name: z.string().trim().min(1).max(200),
    description: z.string().max(4000).nullable().optional(),
    scope: z.enum(ACTIVE_SHELF_SCOPE_IDS).default("global"),
    icon: z.string().trim().min(1).max(60).optional(),
    membership_expression: shelfMembershipExpressionSchema
      .nullable()
      .optional(),
    sort_levels: shelfSortLevelsSchema.optional(),
    featured: z.boolean().optional(),
  })
  .strict();

export const portableUniverseMapSchema = z
  .object({
    name: z.string().trim().min(1).max(200),
    description: z.string().max(4000).nullable().optional(),
    type: universeMapTypeSchema.default("world"),
    region: z.string().max(200).nullable().optional(),
    continuity: z.string().max(200).nullable().optional(),
    image_url: safeHttpUrlSchema.optional(),
    source_url: safeHttpUrlSchema.nullable().optional(),
    attribution: z.string().max(400).nullable().optional(),
    spoiler_note: z.string().max(400).nullable().optional(),
    featured: z.boolean().optional(),
  })
  .strict();

export const portableUniverseResourceSchema = z
  .object({
    name: z.string().trim().min(1).max(200),
    description: z.string().max(2000).nullable().optional(),
    type: universeResourceTypeSchema.default("wiki"),
    url: safeHttpUrlSchema,
    attribution: z.string().max(400).nullable().optional(),
    featured: z.boolean().optional(),
  })
  .strict();

export const portableUniversePlaylistSchema = z
  .object({
    name: z.string().trim().min(1).max(160),
    url: safeHttpUrlSchema.optional(),
    description: z.string().max(500).nullable().optional(),
    source_name: z.string().max(120).nullable().optional(),
  })
  .strict();

export const portableUniverseDocumentSchema = z
  .object({
    schema_version: z.literal(1),
    kind: z.literal("universe"),
    id: portableUniverseIdSchema,
    name: z.string().trim().min(1).max(200),
    description: z.string().max(4000).nullable().optional(),
    tagline: z.string().max(240).nullable().optional(),
    alternate_names: z
      .array(z.string().trim().min(1).max(160))
      .max(20)
      .optional(),
    appearance: z
      .object({
        accent_color: accentColorSchema.nullable().optional(),
        hero_url: safeHttpUrlSchema.optional(),
        hero_attribution: z.string().max(400).nullable().optional(),
        emblem_url: safeHttpUrlSchema.optional(),
        emblem_attribution: z.string().max(400).nullable().optional(),
        hero_style: z.enum(["cinematic", "compact"]).optional(),
        default_tab: universeTabSchema.optional(),
        tabs: z.array(universeNavigationTabConfigSchema).max(10).optional(),
        sections: z
          .array(universeOverviewSectionConfigSchema)
          .max(24)
          .optional(),
      })
      .strict()
      .optional(),
    membership: z
      .object({
        scope: z.enum(ACTIVE_SHELF_SCOPE_IDS).default("global"),
        membership_expression: shelfMembershipExpressionSchema
          .nullable()
          .optional(),
        sort_levels: shelfSortLevelsSchema.optional(),
      })
      .strict()
      .optional(),
    sub_shelves: z.array(portableSubShelfSchema).max(40).optional(),
    orders: z.array(portableOrderDocumentSchema).max(30).optional(),
    maps: z.array(portableUniverseMapSchema).max(50).optional(),
    resources: z.array(portableUniverseResourceSchema).max(100).optional(),
    playlists: z.array(portableUniversePlaylistSchema).max(30).optional(),
  })
  .strict();

export type PortableUniverseDocument = z.infer<
  typeof portableUniverseDocumentSchema
>;

export const DEFAULT_UNIVERSE_OVERVIEW_SECTIONS: UniverseOverviewSectionConfig[] =
  [
    {
      id: "continue",
      type: "continue",
      enabled: true,
      cardAspect: "portrait",
      style: "row",
      maxItems: 8,
    },
    {
      id: "featured_media",
      type: "featured_media",
      enabled: true,
      cardAspect: "auto",
      style: "spotlight",
      maxItems: 8,
    },
    {
      id: "featured_shelves",
      type: "featured_shelves",
      enabled: false,
      cardAspect: "landscape",
      style: "row",
      maxItems: 10,
    },
    {
      id: "thematic_rows",
      type: "thematic_rows",
      enabled: true,
      cardAspect: "auto",
      style: "row",
      maxItems: 10,
    },
    {
      id: "recommended_orders",
      type: "recommended_orders",
      enabled: true,
      cardAspect: "landscape",
      style: "row",
      maxItems: 6,
    },
    {
      id: "world_maps",
      type: "world_maps",
      enabled: true,
      cardAspect: "landscape",
      style: "row",
      maxItems: 6,
    },
    {
      id: "soundtracks",
      type: "soundtracks",
      enabled: true,
      cardAspect: "square",
      style: "row",
      maxItems: 8,
    },
    {
      id: "upcoming_releases",
      type: "upcoming_releases",
      enabled: true,
      cardAspect: "portrait",
      style: "row",
      maxItems: 8,
    },
    {
      id: "lore_resources",
      type: "lore_resources",
      enabled: true,
      cardAspect: "landscape",
      style: "grid",
      maxItems: 8,
    },
    {
      id: "community_highlights",
      type: "community_highlights",
      enabled: true,
      cardAspect: "landscape",
      style: "grid",
      maxItems: 6,
    },
  ];

export const DEFAULT_UNIVERSE_TABS: UniverseNavigationTabConfig[] = [
  { tab: "overview", visibility: "always" },
  { tab: "collection", visibility: "always" },
  { tab: "orders", visibility: "auto" },
  { tab: "world", visibility: "auto" },
  { tab: "community", visibility: "auto" },
];

export interface UniverseProfilePublic {
  shelfId: string;
  portableId: string | null;
  tagline: string | null;
  alternateNames: string[];
  heroFileId: string | null;
  heroSourceUrl: string | null;
  heroAttribution: string | null;
  emblemFileId: string | null;
  emblemSourceUrl: string | null;
  emblemAttribution: string | null;
  accentColor: string | null;
  defaultTab: UniverseTab;
  defaultOrderId: string | null;
  navigationConfig: UniverseNavigationConfig;
  overviewConfig: UniverseOverviewConfig;
  featuredItems: UniverseFeaturedItem[];
  featuredShelfIds: string[];
  featuredPlaylists: UniversePlaylistRef[];
  updatedAt: string;
}

export interface UniverseMapPublic {
  id: string;
  shelfId: string;
  name: string;
  description: string | null;
  mapType: UniverseMapType;
  region: string | null;
  continuity: string | null;
  fileId: string | null;
  sourceUrl: string | null;
  attribution: string | null;
  spoilerNote: string | null;
  isFeatured: boolean;
  sortOrder: number;
  createdByUserId: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface UniverseResourcePublic {
  id: string;
  shelfId: string;
  name: string;
  description: string | null;
  resourceType: UniverseResourceType;
  url: string;
  attribution: string | null;
  isFeatured: boolean;
  sortOrder: number;
  createdByUserId: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface UniverseContributionPublic {
  id: string;
  shelfId: string;
  userId: string;
  authorDisplayName: string;
  kind: UniverseContributionKind;
  title: string | null;
  body: string;
  subjectType: string | null;
  subjectId: string | null;
  subjectTitle: string | null;
  subjectHref: string | null;
  externalTitle: string | null;
  externalUrl: string | null;
  locatorLabel: string | null;
  spoilerWarning: string | null;
  spoilerHiddenByProgress: boolean;
  mentions?: import("./mentions.js").ResolvedMention[];
  isFeatured: boolean;
  canDelete: boolean;
  canFeature: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface UniverseContinueEntry {
  subjectType: string;
  subjectId: string;
  title: string;
  subtitle: string | null;
  href: string;
  artworkFileId: string | null;
  progressPercent: number | null;
  progressLabel: string | null;
  updatedAt: string;
}

export interface UniverseOrderSummary {
  id: string;
  portableId: string;
  name: string;
  description: string | null;
  type: string;
  continuity: string | null;
  currentRevision: number;
  totalEntries: number;
  requiredEntries: number;
  completedEntries: number;
  nextEntry: {
    entryId: string;
    position: number;
    title: string;
    subjectType: string | null;
    subjectId: string | null;
  } | null;
}

export interface UniverseThematicRow {
  shelfId: string;
  name: string;
  description: string | null;
  kind: "basic" | "universe";
  scope: string;
  artworkFileId: string | null;
  itemCount: number;
  items: import("./shelves.js").ShelfWorkSummary[];
}

export interface UniverseSoundtrackSummary {
  kind: "local" | "external";
  id: string;
  name: string;
  description: string | null;
  href: string;
  external: boolean;
  trackCount?: number;
  sourceName?: string | null;
}

export interface UniverseUpcomingItem {
  id: string;
  domain: string;
  title: string;
  releaseDate: string | null;
  releaseLabel: string;
  href: string;
  artworkFileId: string | null;
  reason: string;
}

export interface UniverseOverviewResponse {
  shelf: import("./shelves.js").ShelfPublic;
  profile: UniverseProfilePublic;
  canEdit: boolean;
  canContribute: boolean;
  totalItemCount: number;
  domainCounts: Record<string, number>;
  tabs: Array<{
    tab: UniverseTab;
    visible: boolean;
    hasContent: boolean;
    count: number;
  }>;
  continueItems: UniverseContinueEntry[];
  featuredItems: Array<
    import("./shelves.js").ShelfWorkSummary & {
      caption?: string;
      aspectRatio: UniverseCardAspect;
    }
  >;
  featuredShelves: Array<{
    id: string;
    name: string;
    description: string | null;
    kind: "basic" | "universe";
    scope: string;
    artworkFileId: string | null;
    icon: string;
    itemCount: number;
  }>;
  thematicRows: UniverseThematicRow[];
  recommendedOrders: UniverseOrderSummary[];
  maps: UniverseMapPublic[];
  resources: UniverseResourcePublic[];
  soundtracks: UniverseSoundtrackSummary[];
  upcomingReleases: UniverseUpcomingItem[];
  communityHighlights: UniverseContributionPublic[];
}

export interface UniverseDirectoryCard {
  shelf: import("./shelves.js").ShelfPublic;
  tagline: string | null;
  heroFileId: string | null;
  emblemFileId: string | null;
  accentColor: string | null;
  itemCount: number;
  subShelfCount: number;
  orderCount: number;
}
