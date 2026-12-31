import { z } from "zod";
import { DEFAULT_SHELF_ICON_ID, shelfIconIdSchema } from "./shelf-icons.js";
import type { BookListItem } from "./books.js";
import type { MovieListItem } from "./movies.js";
import type { ShelfScopeId } from "./shelf-scopes.js";
import { SHELF_SCOPE_IDS } from "./shelf-scopes.js";
import type { ShelfExpression } from "./shelf-expression.js";
import { shelfMembershipExpressionSchema } from "./shelf-expression.js";
import type { ShelfSortLevel } from "./shelf-sort.js";
import { shelfSortLevelsSchema } from "./shelf-sort.js";
import type { ProfileCosmetics } from "./profile-cosmetics.js";
import { WORK_SUBJECT_TYPES } from "./subject.js";
export type { ShelfSortLevel } from "./shelf-sort.js";
export type { ShelfScopeId } from "./shelf-scopes.js";

export const SHELF_VISIBILITY_MODES = [
  "private",
  "shared",
  "collaborative",
  "club",
] as const;
const LIBRARY_VIEW_VISIBILITY_MODES = [
  "private",
  "shared",
  "collaborative",
] as const;

export type ShelfVisibility = (typeof SHELF_VISIBILITY_MODES)[number];
export const SHELF_KINDS = ["basic", "universe"] as const;
export type ShelfKind = (typeof SHELF_KINDS)[number];
export const SHELF_ARTWORK_MODES = [
  "icon",
  "upload",
  "media",
  "automatic",
] as const;
export type ShelfArtworkMode = (typeof SHELF_ARTWORK_MODES)[number];

export type ShelfMembershipSource = "manual" | "rule" | "inherited";
export type ShelfMembershipFilter = ShelfMembershipSource | "direct" | "all";

export interface ShelfHierarchyNode {
  shelf: ShelfPublic;
  sortOrder: number;
}

export interface ShelfHierarchy {
  parents: ShelfHierarchyNode[];
  children: ShelfHierarchyNode[];
}

export interface ShelfWorkSummary {
  subjectType: string;
  subjectId: string;
  title: string;
  coverFileId?: string | null;
  /** Domain identity used by the frontend's existing canonical route builders. */
  slug?: string | null;
  creatorNames?: string[];
  href?: string;
}

export interface ShelfEditorPublic {
  userId: string;
  displayName: string;
  discriminator?: string | null;
  profileHandle?: string | null;
  cosmetics?: ProfileCosmetics | null;
}

export interface ShelfMirrorInfo {
  sourceShelfId: string | null;
  sourceAvailable: boolean;
  sourceName: string | null;
}

export interface ShelfPublic {
  id: string;
  kind: ShelfKind;
  name: string;
  icon: string;
  artworkMode: ShelfArtworkMode;
  artworkFileId: string | null;
  description: string | null;
  scope: ShelfScopeId;
  visibility: ShelfVisibility;
  clubId: string | null;
  membershipExpression?: ShelfExpression | null;
  sortLevels: ShelfSortLevel[];
  ownerUserId: string;
  isOwner: boolean;
  mirror?: ShelfMirrorInfo | null;
  createdAt: string;
  updatedAt: string;
}

export interface ShelfSubjectDiscoveryItem {
  shelf: ShelfPublic;
  membershipSources: ShelfMembershipSource[];
}

export interface ShelfSubjectOrderEntry {
  orderId: string;
  orderName: string;
  shelfId: string;
  shelfName: string;
  shelfKind: ShelfKind;
  position: number;
  entryTitle: string | null;
}

export interface ShelfSubjectDiscovery {
  shelves: ShelfSubjectDiscoveryItem[];
  orders: ShelfSubjectOrderEntry[];
}

export const shelfSubjectDiscoveryQuerySchema = z.object({
  subjectType: z.string().min(1).max(40),
  subjectId: z.string().min(1).max(200),
  scope: z.string().optional(),
});

export const universeDirectoryQuerySchema = z.object({
  q: z.string().trim().max(120).optional(),
  cursor: z.string().max(512).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(30),
});

export interface ShelfItemRef {
  subjectType: string;
  subjectId: string;
  sortOrder: number;
  addedAt: string;
  membershipSources: ShelfMembershipSource[];
}

export const shelfItemsPageQuerySchema = z.object({
  cursor: z.string().max(16).regex(/^\d+$/).optional(),
  limit: z.coerce.number().int().min(1).max(100).optional(),
});

export interface ShelfItemsPage {
  items: ShelfItemRef[];
  total: number;
  nextCursor?: string;
}

export interface ShelfPreviewItem {
  shelf: ShelfPublic;
  coverFileIds: (string | null)[];
  itemCount: number;
}

export const shelfDirectoryQuerySchema = z.object({
  q: z.string().trim().max(120).optional(),
  scope: z.enum(SHELF_SCOPE_IDS).optional(),
  kind: z.enum(SHELF_KINDS).optional(),
  visibility: z.enum(SHELF_VISIBILITY_MODES).optional(),
  ownedOnly: z.coerce.boolean().optional(),
  hasRules: z.coerce.boolean().optional(),
  mirrorOnly: z.coerce.boolean().optional(),
  sort: z.enum(["name", "updatedAt", "createdAt"]).default("name"),
  order: z.enum(["asc", "desc"]).default("asc"),
  cursor: z.string().max(16).regex(/^\d+$/).optional(),
  limit: z.coerce.number().int().min(1).max(100).optional(),
});

export interface ResolvedShelfItem extends ShelfItemRef {
  work: BookListItem | MovieListItem | ShelfWorkSummary | null;
  /** @deprecated Use work instead */
  book: BookListItem | null;
}

export interface ShelfDetail {
  shelf: ShelfPublic;
  canEdit: boolean;
  editors: ShelfEditorPublic[];
  hierarchy: ShelfHierarchy;
  items: ResolvedShelfItem[];
  page?: { total: number; nextCursor?: string };
}

export interface ShelfScopeChangePreview {
  incompatibleItems: ShelfItemRef[];
}

export interface ShelfScopeChangeInput {
  confirm: boolean;
  removeIncompatibleManualItems: boolean;
  pruneIncompatibleExclusions?: boolean;
}

export const shelfItemRefSchema = z.object({
  subjectType: z.enum(WORK_SUBJECT_TYPES),
  subjectId: z.string().min(1),
});

export const SHELF_BULK_ITEM_LIMIT = 100;
export const shelfBulkItemsSchema = z
  .object({
    action: z.enum(["add", "remove", "exclude"]),
    items: z.array(shelfItemRefSchema).min(1).max(SHELF_BULK_ITEM_LIMIT),
  })
  .refine(
    ({ items }) =>
      new Set(items.map((item) => `${item.subjectType}:${item.subjectId}`))
        .size === items.length,
    "Bulk Shelf items must not contain duplicates",
  );

export const shelfItemOrderSchema = z.object({
  items: z
    .array(
      z.object({
        subjectType: z.enum(WORK_SUBJECT_TYPES),
        subjectId: z.string().min(1),
        sortOrder: z.number().int().min(0),
      }),
    )
    .min(1),
});

export const shelfChildOrderSchema = z.object({
  children: z
    .array(
      z.object({
        shelfId: z.string().uuid(),
        sortOrder: z.number().int().min(0),
      }),
    )
    .min(1),
});

export const shelfCloneOptionsSchema = z.object({
  name: z.string().trim().min(1).max(120).optional(),
  includeDescendants: z.boolean().default(false),
  copyOrders: z.boolean().default(false),
  preserveAppearance: z.boolean().default(true),
});
export type ShelfCloneOptions = z.infer<typeof shelfCloneOptionsSchema>;

export const createShelfMirrorSchema = z.object({
  name: z.string().trim().min(1).max(120).optional(),
  description: z.string().max(1000).nullable().optional(),
  parentShelfId: z.string().uuid().optional(),
});

export const convertMirrorToCloneSchema = z.object({
  name: z.string().trim().min(1).max(120).optional(),
  includeDescendants: z.boolean().default(false),
  copyOrders: z.boolean().default(false),
  preserveAppearance: z.boolean().default(true),
  deleteMirror: z.boolean().default(true),
});

export interface ShelfClonePreview {
  name: string;
  kind: ShelfKind;
  descendantCount: number;
  directItemCount: number;
  exclusionCount: number;
  orderCount: number;
}

export const shelfArtworkSelectionSchema = z.discriminatedUnion("mode", [
  z.object({ mode: z.literal("icon") }),
  z.object({ mode: z.literal("automatic") }),
  z.object({
    mode: z.literal("media"),
    subjectType: z.enum(WORK_SUBJECT_TYPES),
    subjectId: z.string().min(1).max(200),
  }),
]);

export interface ShelfArtworkCandidate {
  subjectType: string;
  subjectId: string;
  title: string;
  coverFileId: string;
  selected?: boolean;
}

export const shelfAttachChildSchema = z.object({
  childShelfId: z.string().uuid(),
});
export const shelfMoveChildSchema = z.object({
  targetParentShelfId: z.string().uuid(),
});

export const shelfScopeChangeSchema = z.object({
  confirm: z.boolean(),
  removeIncompatibleManualItems: z.boolean(),
  pruneIncompatibleExclusions: z.boolean().optional(),
});

export const createShelfSchema = z.object({
  kind: z.enum(SHELF_KINDS).default("basic"),
  name: z.string().min(1),
  description: z.string().max(1000).nullable().optional(),
  icon: shelfIconIdSchema.default(DEFAULT_SHELF_ICON_ID),
  scope: z.enum(SHELF_SCOPE_IDS).default("global"),
  visibility: z.enum(SHELF_VISIBILITY_MODES).default("private"),
  clubId: z.string().uuid().optional(),
  membershipExpression: shelfMembershipExpressionSchema.optional(),
  sortLevels: shelfSortLevelsSchema.default([]),
  editors: z.array(z.string().uuid()).optional(),
  confirmEmptyEditors: z.boolean().optional(),
});

export const saveLibraryViewSchema = z.object({
  name: z.string().trim().min(1).max(120),
  scope: z.enum(SHELF_SCOPE_IDS),
  expression: shelfMembershipExpressionSchema.unwrap(),
  sortLevels: shelfSortLevelsSchema.default([]),
  mode: z.enum(["snapshot", "dynamic"]),
  visibility: z.enum(LIBRARY_VIEW_VISIBILITY_MODES).default("private"),
});

export const updateShelfSchema = z.object({
  kind: z.enum(SHELF_KINDS).optional(),
  name: z.string().min(1).optional(),
  description: z.string().max(1000).nullable().optional(),
  icon: shelfIconIdSchema.optional(),
  scope: z.enum(SHELF_SCOPE_IDS).optional(),
  visibility: z.enum(SHELF_VISIBILITY_MODES).optional(),
  clubId: z.string().uuid().nullable().optional(),
  membershipExpression: shelfMembershipExpressionSchema.optional(),
  sortLevels: shelfSortLevelsSchema.optional(),
  editors: z.array(z.string().uuid()).optional(),
  confirmEmptyEditors: z.boolean().optional(),
  scopeChange: shelfScopeChangeSchema.optional(),
});

export const shelfEditorsSchema = z.object({
  userIds: z.array(z.string().uuid()),
});
