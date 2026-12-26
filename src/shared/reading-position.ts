import { UriFragment } from "@storyteller-platform/uri-fragment";
import { z } from "zod";
import type { ReadingLocator } from "./reading-progress.js";

export const readingPositionMappingQualities = [
  "exact",
  "mapped",
  "approximate",
  "independent",
] as const;

export const readingPositionMappingQualitySchema = z.enum(
  readingPositionMappingQualities,
);

const progressionSchema = z.number().min(0).max(1);

export const readingPositionAnchorSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("resource"),
    resourceId: z.string().min(1).max(2048),
    fragment: z.string().max(4096).optional(),
    normalizedProgression: progressionSchema.optional(),
    contentRevision: z.string().max(256).optional(),
  }),
  z.object({
    kind: z.literal("page"),
    page: z.number().int().positive(),
    pageIndex: z.number().int().min(0).optional(),
    totalPages: z.number().int().positive().optional(),
    resourceId: z.string().min(1).max(2048).optional(),
    resourceFingerprint: z.string().min(1).max(256).optional(),
    pageLabel: z.string().max(256).optional(),
    contentRevision: z.string().max(256).optional(),
    viewportOffsetY: progressionSchema.optional(),
    normalizedProgression: progressionSchema.optional(),
  }),
  z.object({
    kind: z.literal("chapter"),
    label: z.string().min(1).max(500),
    chapterId: z.string().max(2048).optional(),
    normalizedProgression: progressionSchema.optional(),
  }),
  z.object({
    kind: z.literal("percentage"),
    value: z.number().min(0).max(100),
  }),
  z.object({
    kind: z.literal("temporal"),
    seconds: z.number().finite().min(0),
    durationSeconds: z.number().finite().positive().optional(),
  }),
]);

export type ReadingPositionAnchor = z.infer<typeof readingPositionAnchorSchema>;
export type ReadingPositionMappingQuality = z.infer<
  typeof readingPositionMappingQualitySchema
>;

export const readingPositionInputSchema = z.object({
  sourceType: z.string().min(1).max(80),
  sourceKey: z.string().min(1).max(256),
  position: readingPositionAnchorSchema,
  mappingQuality: readingPositionMappingQualitySchema,
  manifestationId: z.uuid().optional().nullable(),
  representationId: z.uuid().optional().nullable(),
  observedAt: z.string().datetime({ offset: true }).optional(),
});

export type ReadingPositionInput = z.infer<typeof readingPositionInputSchema>;

export interface ReadingPositionPublic {
  id: string;
  sourceType: string;
  sourceKey: string;
  position: ReadingPositionAnchor;
  mappingQuality: ReadingPositionMappingQuality;
  manifestationId: string | null;
  representationId: string | null;
  observedAt: string;
}

export function normalizeUriFragment(fragment: string): string {
  const parsed = new UriFragment(
    fragment.startsWith("#") ? fragment : `#${fragment}`,
  );
  return parsed.toString().replace(/^#/, "");
}

export function uriFragmentIdentifierKind(fragment: string) {
  const parsed = new UriFragment(
    fragment.startsWith("#") ? fragment : `#${fragment}`,
  );
  return parsed.identifier?.kind ?? null;
}

export function serializeEpubCfiFragment(cfi: string): string | null {
  const trimmed = cfi.trim();
  const fragment = trimmed.startsWith("#")
    ? trimmed
    : trimmed.startsWith("epubcfi(")
      ? `#${trimmed}`
      : `#epubcfi(${trimmed})`;
  const parsed = new UriFragment(fragment);
  return parsed.identifier?.kind === "epubcfi"
    ? parsed.toString().replace(/^#/, "")
    : null;
}

export function epubCfiFromFragment(fragment: string): string | null {
  const parsed = new UriFragment(
    fragment.startsWith("#") ? fragment : `#${fragment}`,
  );
  return parsed.identifier?.kind === "epubcfi"
    ? `epubcfi(${parsed.identifier.path})`
    : null;
}

export function normalizeReadingLocatorFragment(
  locator: ReadingLocator,
): ReadingLocator {
  const fragment =
    locator.resourceFragment ??
    (locator.cfi ? serializeEpubCfiFragment(locator.cfi) : undefined);
  return fragment
    ? { ...locator, resourceFragment: normalizeUriFragment(fragment) }
    : locator;
}

export function readingPositionFromLocator(
  rawLocator: ReadingLocator,
): ReadingPositionAnchor | null {
  const locator = normalizeReadingLocatorFragment(rawLocator);
  const progression =
    locator.totalProgression ?? locator.progression ?? undefined;
  if (locator.href || locator.resourceFragment) {
    return {
      kind: "resource",
      resourceId:
        locator.href ??
        (locator.type === "epub-cfi"
          ? "epub-publication"
          : "representation-resource"),
      ...(locator.resourceFragment
        ? { fragment: locator.resourceFragment }
        : {}),
      ...(progression == null ? {} : { normalizedProgression: progression }),
    };
  }
  if (locator.displayPage != null && locator.displayPage > 0) {
    return {
      kind: "page",
      page: locator.displayPage,
      ...(locator.displayTotalPages
        ? { totalPages: locator.displayTotalPages }
        : {}),
      ...(progression == null ? {} : { normalizedProgression: progression }),
    };
  }
  if (progression != null)
    return { kind: "percentage", value: progression * 100 };
  return null;
}

export function readingLocatorFromPosition(
  position: ReadingPositionAnchor,
): ReadingLocator | null {
  switch (position.kind) {
    case "resource": {
      const cfi = position.fragment
        ? epubCfiFromFragment(position.fragment)
        : null;
      return {
        type: cfi ? "epub-cfi" : "resource",
        ...(position.resourceId === "epub-publication" ||
        position.resourceId === "representation-resource"
          ? {}
          : { href: position.resourceId }),
        ...(position.fragment ? { resourceFragment: position.fragment } : {}),
        ...(cfi ? { cfi } : {}),
        ...(position.normalizedProgression == null
          ? {}
          : { totalProgression: position.normalizedProgression }),
      };
    }
    case "page":
      return {
        type: "manual-page",
        displayPage: position.page,
        ...(position.totalPages == null
          ? {}
          : { displayTotalPages: position.totalPages }),
        ...(position.normalizedProgression == null
          ? {}
          : { totalProgression: position.normalizedProgression }),
      };
    case "chapter":
      return {
        type: "manual-chapter",
        title: position.label,
        ...(position.normalizedProgression == null
          ? {}
          : { totalProgression: position.normalizedProgression }),
      };
    case "percentage":
      return {
        type: "manual-percentage",
        totalProgression: position.value / 100,
      };
    case "temporal":
      return null;
  }
}
