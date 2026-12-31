import { z } from "zod";
import { WORK_SUBJECT_TYPES } from "./subject.js";

export const ORDER_TYPES = [
  "publication",
  "release",
  "chronological",
  "recommended",
  "completionist",
  "custom",
] as const;

export const orderTypeSchema = z.enum(ORDER_TYPES);
export type OrderType = z.infer<typeof orderTypeSchema>;

export const portableOrderIdSchema = z
  .string()
  .trim()
  .min(1)
  .max(200)
  .regex(/^[a-z0-9][a-z0-9._-]*$/);

const portableIdentifierSchema = z.object({
  provider: z.string().trim().min(1).max(80),
  value: z.string().trim().min(1).max(300),
});

export const portableMediaReferenceSchema = z
  .object({
    title: z.string().trim().min(1).max(500),
    domain: z.enum(WORK_SUBJECT_TYPES).optional(),
    creator: z.string().trim().min(1).max(300).optional(),
    releaseYear: z.number().int().min(1).max(9999).optional(),
    seasonNumber: z.number().int().min(1).max(999).optional(),
    episodeNumber: z.number().int().min(1).max(9999).optional(),
    identifiers: z.array(portableIdentifierSchema).max(32).default([]),
    source: z
      .object({
        name: z.string().trim().min(1).max(200),
        url: z.string().url().max(2048).optional(),
      })
      .optional(),
  })
  .strict();

export type PortableMediaReference = z.infer<
  typeof portableMediaReferenceSchema
>;

export const portableEntryIdSchema = z
  .string()
  .min(1)
  .max(128)
  .regex(/^[A-Za-z0-9][A-Za-z0-9._:-]*$/);

export const orderEntryGroupSchema = z
  .object({
    id: portableEntryIdSchema,
    name: z.string().trim().min(1).max(200),
    mode: z.enum(["sequential", "parallel"]).default("sequential"),
  })
  .strict();

export const orderEntrySegmentSchema = z
  .object({
    kind: z.enum(["chapters", "pages", "timestamp", "episodes"]),
    label: z.string().trim().min(1).max(200),
    start: z.string().trim().min(1).max(80).optional(),
    end: z.string().trim().min(1).max(80).optional(),
  })
  .strict();

export type OrderEntrySegment = z.infer<typeof orderEntrySegmentSchema>;

export const orderEntrySchema = portableMediaReferenceSchema
  .extend({
    id: portableEntryIdSchema.optional(),
    note: z.string().max(4000).optional(),
    optional: z.boolean().default(false),
    alternatives: z.array(portableMediaReferenceSchema).max(32).default([]),
    group: orderEntryGroupSchema.optional(),
    segment: orderEntrySegmentSchema.optional(),
  })
  .strict();

const portableOrderReferenceSchema = z
  .object({
    title: z.string().trim().min(1).max(500),
    domain: z.enum(WORK_SUBJECT_TYPES).optional(),
    creator: z.string().trim().min(1).max(300).optional(),
    release_year: z.number().int().min(1).max(9999).optional(),
    season_number: z.number().int().min(1).max(999).optional(),
    episode_number: z.number().int().min(1).max(9999).optional(),
    identifiers: z.array(portableIdentifierSchema).max(32).default([]),
    source: z
      .object({
        name: z.string().trim().min(1).max(200),
        url: z.string().url().max(2048).optional(),
      })
      .optional(),
  })
  .strict();

export const portableOrderEntrySchema = z
  .object({
    id: portableEntryIdSchema,
    title: z.string().trim().min(1).max(500),
    domain: z.enum(WORK_SUBJECT_TYPES).optional(),
    creator: z.string().trim().min(1).max(300).optional(),
    release_year: z.number().int().min(1).max(9999).optional(),
    season_number: z.number().int().min(1).max(999).optional(),
    episode_number: z.number().int().min(1).max(9999).optional(),
    identifiers: z.array(portableIdentifierSchema).max(32).default([]),
    source: z
      .object({
        name: z.string().trim().min(1).max(200),
        url: z.string().url().max(2048).optional(),
      })
      .optional(),
    note: z.string().max(4000).optional(),
    optional: z.boolean().default(false),
    alternatives: z.array(portableOrderReferenceSchema).max(32).default([]),
    group: orderEntryGroupSchema.optional(),
    segment: orderEntrySegmentSchema.optional(),
  })
  .strict();

export const orderSourceSchema = z
  .object({
    name: z.string().trim().min(1).max(200),
    url: z.string().url().max(2048).optional(),
  })
  .strict();

export const portableOrderDocumentSchema = z
  .object({
    schema_version: z.literal(1),
    kind: z.literal("media_order"),
    id: portableOrderIdSchema,
    name: z.string().trim().min(1).max(200),
    description: z.string().max(4000).nullable().optional(),
    type: orderTypeSchema,
    source: orderSourceSchema.nullable().optional(),
    continuity: z.string().trim().min(1).max(200).nullable().optional(),
    entries: z.array(portableOrderEntrySchema).max(10000),
  })
  .strict()
  .superRefine((document, context) => {
    const ids = document.entries.map((entry) => entry.id);
    if (new Set(ids).size !== ids.length) {
      context.addIssue({
        code: "custom",
        message: "Order entry IDs must be unique",
        path: ["entries"],
      });
    }
  });

export type OrderEntryInput = z.input<typeof orderEntrySchema>;
export type OrderEntryDraft = z.output<typeof orderEntrySchema>;
export type PortableOrderDocument = z.infer<typeof portableOrderDocumentSchema>;
export type PortableOrderEntry = z.infer<typeof portableOrderEntrySchema>;
export interface OrderEntryCompletionState {
  status: "completed" | "skipped" | "in_progress" | "unstarted" | "unavailable";
  progressPercent: number | null;
  source:
    "direct" | "collected_edition" | "alternative" | "order_override" | "none";
  segmentAutoTracked: boolean;
  href: string | null;
  userState?: "completed" | "skipped" | null;
}

export const orderEntryUserStateSchema = z
  .object({
    state: z.enum(["completed", "skipped", "none"]),
  })
  .strict();

export const bulkOrderEntryUserStateSchema = z
  .object({
    entryIds: z.array(z.string().min(1).max(200)).min(1).max(200),
    state: z.enum(["completed", "skipped", "none"]),
  })
  .strict();

export type OrderEntry = z.output<typeof orderEntrySchema> & {
  readingState?: import("./comics.js").ComicListItem["readingState"];
  completion?: OrderEntryCompletionState;
  id: string;
  position: number;
  resolution: {
    state: "resolved" | "ambiguous" | "unresolved" | "unavailable";
    subjectType: string | null;
    subjectId: string | null;
  };
};

export const generateOrderPreviewSchema = z
  .object({
    shelfId: z.string().uuid(),
    mode: z.enum(["publication", "release"]).default("publication"),
    limit: z.number().int().min(1).max(2000).default(500),
  })
  .strict();

export interface OrderGeneratedEntryPreview {
  title: string;
  domain: (typeof WORK_SUBJECT_TYPES)[number];
  creator?: string;
  releaseYear?: number;
  releaseDate: string | null;
  subjectType: string;
  subjectId: string;
}

export interface OrderGeneratedPreview {
  mode: "publication" | "release";
  shelfId: string;
  shelfName: string;
  suggestedName: string;
  entries: OrderGeneratedEntryPreview[];
  undatedCount: number;
  truncated: boolean;
}

export interface OrderProgressSummary {
  orderId: string;
  revisionNumber: number;
  totalEntries: number;
  requiredEntries: number;
  completedRequiredEntries: number;
  inProgressEntries: number;
  unresolvedEntries: number;
  unavailableEntries: number;
  percentComplete: number;
  nextEntry: {
    entryId: string;
    position: number;
    title: string;
    subjectType: string | null;
    subjectId: string | null;
    href: string | null;
    groupName: string | null;
    segmentLabel: string | null;
  } | null;
}

export const createOrderSchema = z
  .object({
    portableId: portableOrderIdSchema.optional(),
    name: z.string().trim().min(1).max(200),
    description: z.string().max(4000).nullable().optional(),
    type: orderTypeSchema.default("custom"),
    source: orderSourceSchema.nullable().optional(),
    continuity: z.string().trim().min(1).max(200).nullable().optional(),
    shelfId: z.string().uuid().optional(),
    clubId: z.string().uuid().optional(),
    entries: z.array(orderEntrySchema).max(10000).default([]),
  })
  .strict()
  .refine((value) => value.shelfId || value.clubId, {
    message: "An Order must be associated with a shelf or Club",
  });

export type CreateOrderInput = z.infer<typeof createOrderSchema>;

export const updateOrderSchema = z
  .object({
    expectedRevision: z.number().int().min(1),
    name: z.string().trim().min(1).max(200).optional(),
    description: z.string().max(4000).nullable().optional(),
    type: orderTypeSchema.optional(),
    source: orderSourceSchema.nullable().optional(),
    continuity: z.string().trim().min(1).max(200).nullable().optional(),
    entries: z.array(orderEntrySchema).max(10000).optional(),
  })
  .strict()
  .refine(
    (value) =>
      value.name !== undefined ||
      value.description !== undefined ||
      value.type !== undefined ||
      value.source !== undefined ||
      value.continuity !== undefined ||
      value.entries !== undefined,
    { message: "At least one Order field must be updated" },
  );

export type UpdateOrderInput = z.infer<typeof updateOrderSchema>;

export const orderAssociationSchema = z
  .object({
    shelfId: z.string().uuid().optional(),
    clubId: z.string().uuid().optional(),
  })
  .strict()
  .refine((value) => value.shelfId || value.clubId, {
    message: "A shelf or Club association is required",
  });

export const orderEditorsSchema = z.object({
  userIds: z.array(z.string().uuid()).max(100),
});

export const resolveOrderEntrySchema = z
  .object({
    expectedRevision: z.number().int().min(1),
    subjectType: z.enum(WORK_SUBJECT_TYPES),
    subjectId: z.string().min(1).max(300),
  })
  .strict();

export const orderResolutionPreviewQuerySchema = z.object({
  offset: z.coerce.number().int().min(0).default(0),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});

export const listOrdersQuerySchema = z
  .object({
    shelfId: z.string().uuid().optional(),
    clubId: z.string().uuid().optional(),
    includeArchived: z
      .enum(["true", "false"])
      .default("false")
      .transform((value) => value === "true"),
  })
  .refine((value) => !(value.shelfId && value.clubId), {
    message: "Filter by a shelf or Club, not both",
  });

export interface OrderMatchCandidate {
  type: string;
  id: string;
  title: string;
}

export interface OrderEntryResolutionPreview {
  entryId: string;
  position: number;
  state: "resolved" | "ambiguous" | "unresolved";
  candidates: OrderMatchCandidate[];
}

export interface OrderResolutionPreview {
  totalEntries: number;
  offset: number;
  limit: number;
  entries: OrderEntryResolutionPreview[];
}

export interface OrderSource {
  name: string;
  url?: string;
}

export interface OrderPublic {
  id: string;
  portableId: string;
  ownerUserId: string;
  name: string;
  description: string | null;
  type: OrderType;
  source: OrderSource | null;
  continuity: string | null;
  currentRevision: number;
  archivedAt: string | null;
  canEdit: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface OrderRevision {
  id: string;
  orderId: string;
  number: number;
  name: string;
  description: string | null;
  type: OrderType;
  source: OrderSource | null;
  continuity: string | null;
  createdByUserId: string | null;
  createdAt: string;
}

export interface OrderAssociation {
  kind: "shelf" | "club";
  id: string;
  name: string;
}

export interface OrderEditor {
  userId: string;
  displayName: string;
  discriminator?: string | null;
  profileHandle?: string | null;
}

export interface OrderDetail {
  order: OrderPublic;
  revision: OrderRevision;
  entries: OrderEntry[];
  associations: OrderAssociation[];
  editors: OrderEditor[];
  page?: {
    totalEntries: number;
    offset: number;
    limit: number;
  };
}
