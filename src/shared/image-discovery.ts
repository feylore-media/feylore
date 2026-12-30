import { z } from "zod";
import { safeHttpUrlSchema } from "./universes.js";

export const IMAGE_DISCOVERY_PURPOSES = [
  "universe_hero",
  "universe_emblem",
  "universe_map",
  "shelf_artwork",
  "cover",
  "other",
] as const;

export const imageDiscoveryPurposeSchema = z.enum(IMAGE_DISCOVERY_PURPOSES);
export type ImageDiscoveryPurpose = z.infer<typeof imageDiscoveryPurposeSchema>;

export const imageDiscoveryQuerySchema = z
  .object({
    q: z.string().trim().min(1).max(200),
    purpose: imageDiscoveryPurposeSchema.default("other"),
    provider: z.string().trim().min(1).max(80).optional(),
    limit: z.coerce.number().int().min(1).max(24).default(12),
  })
  .strict();

export const imageImportApprovalSchema = z
  .object({
    imageUrl: safeHttpUrlSchema,
    sourceUrl: safeHttpUrlSchema.nullable().optional(),
    attribution: z.string().trim().max(400).nullable().optional(),
    approved: z.literal(true),
  })
  .strict();

export interface ImageDiscoveryCandidate {
  id: string;
  provider: string;
  title: string;
  imageUrl: string;
  thumbnailUrl: string;
  sourceUrl: string;
  width: number | null;
  height: number | null;
  mimeType: string | null;
  attribution: string | null;
  license: string | null;
}

export interface ImageDiscoveryResponse {
  query: string;
  suggestions: string[];
  providers: Array<{ id: string; name: string }>;
  results: ImageDiscoveryCandidate[];
  warning?: string;
}
