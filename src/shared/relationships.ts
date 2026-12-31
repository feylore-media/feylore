import { z } from "zod";

export const relationshipEntityTypeSchema = z.enum([
  "book",
  "audiobook",
  "comic",
  "movie",
  "tv",
]);
export type RelationshipEntityType = z.infer<
  typeof relationshipEntityTypeSchema
>;

export const relationshipTypeSchema = z.enum([
  "related_edition",
  "audio_narration_of",
  "has_audio_narration",
  "abridgment_of",
  "abridged_as",
  "adapted_from",
  "adapted_as",
  "based_on",
  "basis_for",
  "novelization_of",
  "novelized_as",
  "contains",
  "contained_in",
  "companion_to",
  "supplement_to",
  "supplemented_by",
  "spin_off_of",
  "has_spin_off",
  "sequel_to",
  "prequel_to",
  "related_to",
]);
export type RelationshipType = z.infer<typeof relationshipTypeSchema>;

export const relatedGroupSchema = z.enum([
  "semantic",
  "people",
  "series",
  "representations",
]);
export type RelatedGroup = z.infer<typeof relatedGroupSchema>;

export const relatedGroupsQuerySchema = z.object({
  groups: z
    .string()
    .optional()
    .transform((value) =>
      value
        ? [
            ...new Set(
              value
                .split(",")
                .map((group) => group.trim())
                .filter(Boolean),
            ),
          ]
        : ["semantic"],
    )
    .pipe(z.array(relatedGroupSchema).min(1).max(4)),
  limit: z.coerce.number().int().min(1).max(50).default(20),
  cursor: z.coerce.number().int().min(0).default(0),
});

export const relationshipCreateSchema = z.object({
  targetType: relationshipEntityTypeSchema,
  targetId: z.string().min(1),
  relationshipType: relationshipTypeSchema,
});

export const relationshipUpdateSchema = z.object({
  relationshipType: relationshipTypeSchema,
});

export const relationshipSearchQuerySchema = z.object({
  q: z.string().trim().min(1).max(200),
  types: z
    .string()
    .optional()
    .transform((value) =>
      value
        ? [
            ...new Set(
              value
                .split(",")
                .map((item) => item.trim())
                .filter(Boolean),
            ),
          ]
        : ["book", "audiobook", "comic", "movie", "tv"],
    )
    .pipe(z.array(relationshipEntityTypeSchema).min(1).max(5)),
  limit: z.coerce.number().int().min(1).max(25).default(12),
});

export const relationshipTypeRegistry: Record<
  RelationshipType,
  { inverse: RelationshipType; symmetric?: boolean }
> = {
  related_edition: { inverse: "related_edition", symmetric: true },
  audio_narration_of: { inverse: "has_audio_narration" },
  has_audio_narration: { inverse: "audio_narration_of" },
  abridgment_of: { inverse: "abridged_as" },
  abridged_as: { inverse: "abridgment_of" },
  adapted_from: { inverse: "adapted_as" },
  adapted_as: { inverse: "adapted_from" },
  based_on: { inverse: "basis_for" },
  basis_for: { inverse: "based_on" },
  novelization_of: { inverse: "novelized_as" },
  novelized_as: { inverse: "novelization_of" },
  contains: { inverse: "contained_in" },
  contained_in: { inverse: "contains" },
  companion_to: { inverse: "companion_to", symmetric: true },
  supplement_to: { inverse: "supplemented_by" },
  supplemented_by: { inverse: "supplement_to" },
  spin_off_of: { inverse: "has_spin_off" },
  has_spin_off: { inverse: "spin_off_of" },
  sequel_to: { inverse: "prequel_to" },
  prequel_to: { inverse: "sequel_to" },
  related_to: { inverse: "related_to", symmetric: true },
};

export function inverseRelationshipType(
  type: RelationshipType,
): RelationshipType {
  return relationshipTypeRegistry[type].inverse;
}

export function libraryTargetTypeForRelationshipEntity(
  type: RelationshipEntityType,
): "book" | "audiobook" | "comic" | "movie" | "show" {
  return type === "tv" ? "show" : type;
}

export function validateRelationshipEndpoints(
  sourceType: RelationshipEntityType,
  targetType: RelationshipEntityType,
  relationshipType: RelationshipType,
): { ok: true } | { ok: false; reason: string } {
  switch (relationshipType) {
    case "audio_narration_of":
      if (
        sourceType !== "audiobook" ||
        (targetType !== "book" && targetType !== "comic")
      ) {
        return {
          ok: false,
          reason:
            "audio_narration_of requires an audiobook source and a book or comic target",
        };
      }
      return { ok: true };
    case "has_audio_narration":
      if (
        (sourceType !== "book" && sourceType !== "comic") ||
        targetType !== "audiobook"
      ) {
        return {
          ok: false,
          reason:
            "has_audio_narration requires a book or comic source and an audiobook target",
        };
      }
      return { ok: true };
    case "novelization_of":
      if (
        (sourceType !== "book" && sourceType !== "audiobook") ||
        (targetType !== "movie" &&
          targetType !== "tv" &&
          targetType !== "comic")
      ) {
        return {
          ok: false,
          reason:
            "novelization_of requires a book or audiobook source and a movie, tv, or comic target",
        };
      }
      return { ok: true };
    case "novelized_as":
      if (
        (sourceType !== "movie" &&
          sourceType !== "tv" &&
          sourceType !== "comic") ||
        (targetType !== "book" && targetType !== "audiobook")
      ) {
        return {
          ok: false,
          reason:
            "novelized_as requires a movie, tv, or comic source and a book or audiobook target",
        };
      }
      return { ok: true };
    case "related_edition": {
      const same = sourceType === targetType;
      const bookAudio =
        (sourceType === "book" && targetType === "audiobook") ||
        (sourceType === "audiobook" && targetType === "book");
      if (!same && !bookAudio) {
        return {
          ok: false,
          reason:
            "related_edition requires works of the same media type or a book/audiobook pair",
        };
      }
      return { ok: true };
    }
    case "abridgment_of":
    case "abridged_as": {
      const same = sourceType === targetType;
      const bookAudio =
        (sourceType === "book" && targetType === "audiobook") ||
        (sourceType === "audiobook" && targetType === "book");
      if (!same && !bookAudio) {
        return {
          ok: false,
          reason: `${relationshipType} requires works of the same media type or a book/audiobook pair`,
        };
      }
      return { ok: true };
    }
    default:
      return { ok: true };
  }
}

export interface RelatedWorkRef {
  id: string;
  type: RelationshipEntityType;
  title: string;
  slug: string;
  href: string;
  coverFileId: string | null;
}

export interface RelatedSemanticItem extends RelatedWorkRef {
  relationshipId: string;
  relationshipType: RelationshipType;
  connectionKind: "direct" | "derived_via_source";
  viaWork?: RelatedWorkRef;
  sourceRelationshipType?: RelationshipType;
  provenance: "user" | "provider";
}

export interface RelatedSemanticGroup {
  count: number;
  items: RelatedSemanticItem[];
  nextCursor: number | null;
}
