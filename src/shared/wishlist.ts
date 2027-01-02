import { z } from "zod";
import { contentVisibilitySchema } from "./consumption.js";

export const WISHLIST_STATUSES = [
  "wanted",
  "announced",
  "preordered",
  "ordered",
  "acquired",
  "no_longer_wanted",
] as const;
export type WishlistStatus = (typeof WISHLIST_STATUSES)[number];

export const WISHLIST_MEDIUMS = ["any", "physical", "digital"] as const;
export type WishlistMedium = (typeof WISHLIST_MEDIUMS)[number];

export const WISHLIST_TARGET_KINDS = [
  "work",
  "external_release",
  "manual",
] as const;
export type WishlistTargetKind = (typeof WISHLIST_TARGET_KINDS)[number];

const httpUrlSchema = z
  .string()
  .trim()
  .max(2048)
  .refine((val) => {
    try {
      const u = new URL(val);
      return u.protocol === "http:" || u.protocol === "https:";
    } catch {
      return false;
    }
  }, "URL must use http or https");

export const wishlistCreateSchema = z.object({
  name: z.string().trim().min(1).max(120),
  description: z.string().trim().max(1000).nullable().optional(),
  visibility: contentVisibilitySchema.default("private"),
  clubId: z.string().uuid().nullable().optional(),
  shareNotesAndPrices: z.boolean().default(false),
});

export const wishlistUpdateSchema = wishlistCreateSchema.partial();

export const wishlistGrantSchema = z.object({
  userId: z.string().uuid(),
  canEdit: z.boolean().default(false),
});

export const wishlistItemCreateSchema = z.object({
  wishlistId: z.string().uuid().optional(),
  targetKind: z.enum(WISHLIST_TARGET_KINDS).default("work"),
  subjectType: z.string().min(1).max(40).nullable().optional(),
  subjectId: z.string().min(1).max(200).nullable().optional(),
  manifestationId: z.string().uuid().nullable().optional(),
  externalReleaseId: z.string().uuid().nullable().optional(),
  titleSnapshot: z.string().trim().min(1).max(300),
  creatorSnapshot: z.string().trim().max(200).nullable().optional(),
  artworkFileId: z.string().uuid().nullable().optional(),
  externalCoverUrl: httpUrlSchema.nullable().optional(),
  externalProvider: z.string().min(1).max(60).nullable().optional(),
  externalIdentifier: z.string().min(1).max(200).nullable().optional(),
  status: z.enum(WISHLIST_STATUSES).default("wanted"),
  acquisitionMedium: z.enum(WISHLIST_MEDIUMS).default("any"),
  desiredFormat: z.string().trim().max(80).nullable().optional(),
  editionNote: z.string().trim().max(200).nullable().optional(),
  priority: z.number().int().min(1).max(5).default(3),
  targetPriceCents: z
    .number()
    .int()
    .min(0)
    .max(100_000_000)
    .nullable()
    .optional(),
  currency: z.string().trim().length(3).toUpperCase().nullable().optional(),
  acquisitionUrl: httpUrlSchema.nullable().optional(),
  notes: z.string().trim().max(2000).nullable().optional(),
  expectedReleaseDate: z.string().max(40).nullable().optional(),
  expectedReleaseBucket: z.string().max(20).nullable().optional(),
});

export const wishlistItemUpdateSchema = z.object({
  wishlistId: z.string().uuid().optional(),
  status: z.enum(WISHLIST_STATUSES).optional(),
  acquisitionMedium: z.enum(WISHLIST_MEDIUMS).optional(),
  desiredFormat: z.string().trim().max(80).nullable().optional(),
  editionNote: z.string().trim().max(200).nullable().optional(),
  priority: z.number().int().min(1).max(5).optional(),
  targetPriceCents: z
    .number()
    .int()
    .min(0)
    .max(100_000_000)
    .nullable()
    .optional(),
  currency: z.string().trim().length(3).toUpperCase().nullable().optional(),
  acquisitionUrl: httpUrlSchema.nullable().optional(),
  notes: z.string().trim().max(2000).nullable().optional(),
  manifestationId: z.string().uuid().nullable().optional(),
});

export const wishlistAcquireSchema = z.object({
  mode: z.enum(["untracked", "physical_copy", "digital_library"]),
  resolvedPhysicalCopyId: z.string().uuid().nullable().optional(),
  resolvedWorkId: z.string().min(1).max(200).nullable().optional(),
});

export interface WishlistPublic {
  id: string;
  ownerUserId: string;
  name: string;
  description: string | null;
  isDefault: boolean;
  visibility: "private" | "followers" | "app";
  clubId: string | null;
  shareNotesAndPrices: boolean;
  sortOrder: number;
  isOwner: boolean;
  canEdit: boolean;
  itemCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface WishlistItemPublic {
  id: string;
  wishlistId: string;
  addedByUserId: string;
  targetKind: WishlistTargetKind;
  subjectType: string | null;
  subjectId: string | null;
  manifestationId: string | null;
  externalReleaseId: string | null;
  titleSnapshot: string;
  creatorSnapshot: string | null;
  artworkFileId: string | null;
  externalCoverUrl: string | null;
  externalProvider: string | null;
  externalIdentifier: string | null;
  status: WishlistStatus;
  acquisitionMedium: WishlistMedium;
  desiredFormat: string | null;
  editionNote: string | null;
  priority: number;
  targetPriceCents: number | null;
  currency: string | null;
  acquisitionUrl: string | null;
  notes: string | null;
  expectedReleaseDate: string | null;
  expectedReleaseBucket: string | null;
  acquiredAt: string | null;
  resolvedPhysicalCopyId: string | null;
  resolvedWorkId: string | null;
  href: string | null;
  inLibrary?: boolean;
  availableFormats?: string[];
  exactOwnedMatch?: boolean;
  createdAt: string;
  updatedAt: string;
}
