import { z } from "zod";
import {
  buildComicHalfSpatialFragment,
  buildMediaTemporalFragment,
  buildPageFragment,
  buildTextDirectiveFragment,
  normalizeUriFragmentSafe,
  serializeEpubCfiFragmentSafe,
} from "./fragments.js";

/**
 * Mapping quality for locator resolution and conversion across schemes,
 * representations, or verified equivalent Works.
 */
export const mappingQualities = [
  "exact",
  "verified",
  "user_confirmed",
  "approximate",
  "unavailable",
] as const;

export const mappingQualitySchema = z.enum(mappingQualities);
export type MappingQuality = z.infer<typeof mappingQualitySchema>;

export const serializedDomRangePointSchema = z.object({
  cssSelector: z.string().min(1),
  textNodeIndex: z.number().int().min(0),
  charOffset: z.number().int().min(0).optional(),
});

export const serializedDomRangeSchema = z.object({
  start: serializedDomRangePointSchema,
  end: serializedDomRangePointSchema.optional(),
});

export type SerializedDomRange = z.infer<typeof serializedDomRangeSchema>;

export const canonicalLocatorTextSchema = z.object({
  before: z.string().optional(),
  highlight: z.string().optional(),
  after: z.string().optional(),
});

export type CanonicalLocatorText = z.infer<typeof canonicalLocatorTextSchema>;

export const canonicalLocatorOtherLocationsSchema = z
  .object({
    cssSelector: z.string().max(4096).optional(),
    partialCfi: z.string().max(4096).optional(),
    domRange: serializedDomRangeSchema.optional(),
    pageIndex: z.number().int().min(0).optional(),
    totalPages: z.number().int().positive().optional(),
    pageLabel: z.string().max(256).optional(),
    pageHalf: z.enum(["left", "right"]).nullable().optional(),
    viewportOffsetY: z.number().min(0).max(1).nullable().optional(),
    durationSeconds: z.number().finite().positive().optional(),
    trackIndex: z.number().int().min(0).optional(),
    chapterIndex: z.number().int().min(0).optional(),
    editionId: z.string().max(128).optional(),
    contentRevision: z.string().max(256).optional(),
    resourceFingerprint: z.string().max(256).optional(),
    spineIndex: z.number().int().min(0).optional(),
  })
  .strict();

export type CanonicalLocatorOtherLocations = z.infer<
  typeof canonicalLocatorOtherLocationsSchema
>;

export const canonicalLocatorLocationsSchema = z.object({
  fragments: z.array(z.string().min(1).max(4096)).max(32).optional(),
  progression: z.number().min(0).max(1).optional(),
  totalProgression: z.number().min(0).max(1).optional(),
  position: z.number().int().min(1).optional(),
  otherLocations: canonicalLocatorOtherLocationsSchema.optional(),
});

export type CanonicalLocatorLocations = z.infer<
  typeof canonicalLocatorLocationsSchema
>;

/**
 * RWPM-compliant Readium Locator JSON shape — Feylore's single canonical
 * structured location model across readers, players, sync adapters,
 * bookmarks, highlights, annotations, quotes, Journal, and Club spoilers.
 */
export const canonicalLocatorSchema = z.object({
  href: z.string().min(1).max(2048),
  type: z.string().min(1).max(256),
  title: z.string().max(1024).optional(),
  locations: canonicalLocatorLocationsSchema.default({}),
  text: canonicalLocatorTextSchema.optional(),
});

export type CanonicalLocator = z.infer<typeof canonicalLocatorSchema>;

export const nativeLocatorSchemes = [
  "readium",
  "koreader_xpointer",
  "kobo_bookmark",
  "opds_progression",
  "gpodder_seconds",
  "manual_input",
] as const;

export const nativeLocatorSchemeSchema = z.enum(nativeLocatorSchemes);
export type NativeLocatorScheme = z.infer<typeof nativeLocatorSchemeSchema>;

/**
 * Retained strictly for provenance, lossless round-tripping, and diagnostics.
 * Never used as a competing authoritative position model.
 */
export const nativeLocatorProvenanceSchema = z.object({
  scheme: nativeLocatorSchemeSchema,
  rawValue: z.union([z.string().max(8192), z.record(z.string(), z.unknown())]),
  sourceApp: z.string().max(128).optional(),
  contentRevision: z.string().max(256).optional(),
  receivedAt: z.string().datetime({ offset: true }),
});

export type NativeLocatorProvenance = z.infer<
  typeof nativeLocatorProvenanceSchema
>;

export const PHYSICAL_LOCATOR_HREF = "urn:feylore:physical";
export const PHYSICAL_LOCATOR_TYPE = "application/vnd.feylore.physical";
export const MEDIA_LOCATOR_HREF = "urn:feylore:media";

export function physicalLocator(input: {
  page?: number;
  totalPages?: number;
  chapter?: string;
  totalProgression?: number;
}): CanonicalLocator {
  const fragments: string[] = [];
  if (input.page != null && input.page >= 1) {
    fragments.push(buildPageFragment(input.page));
  }
  const progression =
    input.totalProgression != null
      ? Math.max(0, Math.min(1, input.totalProgression))
      : input.page != null && input.totalPages != null && input.totalPages > 0
        ? Math.max(0, Math.min(1, input.page / input.totalPages))
        : undefined;

  return {
    href: PHYSICAL_LOCATOR_HREF,
    type: PHYSICAL_LOCATOR_TYPE,
    ...(input.chapter ? { title: input.chapter } : {}),
    locations: {
      ...(fragments.length > 0 ? { fragments } : {}),
      ...(input.page != null && input.page >= 1
        ? { position: Math.floor(input.page) }
        : {}),
      ...(progression != null ? { totalProgression: progression } : {}),
      ...(input.totalPages != null && input.totalPages > 0
        ? {
            otherLocations: {
              ...(input.page != null && input.page >= 1
                ? { pageIndex: Math.floor(input.page) - 1 }
                : {}),
              totalPages: Math.floor(input.totalPages),
            },
          }
        : {}),
    },
  };
}

export function pdfPageLocator(input: {
  pageIndex: number;
  totalPages?: number;
  pageLabel?: string;
  viewportOffsetY?: number | null;
  totalProgression?: number;
  contentRevision?: string;
  resourceFingerprint?: string;
  title?: string;
  href?: string;
}): CanonicalLocator {
  const pageIndex = Math.max(0, Math.floor(input.pageIndex));
  const totalProgression =
    input.totalProgression != null
      ? Math.max(0, Math.min(1, input.totalProgression))
      : input.totalPages && input.totalPages > 0
        ? Math.max(0, Math.min(1, (pageIndex + 1) / input.totalPages))
        : undefined;

  return {
    href: input.href ?? `urn:feylore:pdf/page/${pageIndex}`,
    type: "application/pdf",
    ...(input.title ? { title: input.title } : {}),
    locations: {
      fragments: [buildPageFragment(pageIndex + 1)],
      position: pageIndex + 1,
      ...(totalProgression != null ? { totalProgression } : {}),
      otherLocations: {
        pageIndex,
        ...(input.totalPages != null && input.totalPages > 0
          ? { totalPages: Math.floor(input.totalPages) }
          : {}),
        ...(input.pageLabel ? { pageLabel: input.pageLabel } : {}),
        ...(input.viewportOffsetY != null
          ? { viewportOffsetY: Math.max(0, Math.min(1, input.viewportOffsetY)) }
          : {}),
        ...(input.contentRevision
          ? { contentRevision: input.contentRevision }
          : {}),
        ...(input.resourceFingerprint
          ? { resourceFingerprint: input.resourceFingerprint }
          : {}),
      },
    },
  };
}

export function comicPageLocator(input: {
  pageIndex: number;
  totalPages?: number;
  href?: string;
  mediaType?: string;
  pageHalf?: "left" | "right" | null;
  viewportOffsetY?: number | null;
  totalProgression?: number;
  contentRevision?: string;
  resourceFingerprint?: string;
  title?: string;
}): CanonicalLocator {
  const pageIndex = Math.max(0, Math.floor(input.pageIndex));
  const fragments: string[] = [buildPageFragment(pageIndex + 1)];
  if (input.pageHalf === "left" || input.pageHalf === "right") {
    fragments.push(buildComicHalfSpatialFragment(input.pageHalf));
  }
  const totalProgression =
    input.totalProgression != null
      ? Math.max(0, Math.min(1, input.totalProgression))
      : input.totalPages && input.totalPages > 0
        ? Math.max(0, Math.min(1, (pageIndex + 1) / input.totalPages))
        : undefined;

  return {
    href: input.href ?? `urn:feylore:comic/page/${pageIndex}`,
    type: input.mediaType ?? "image/jpeg",
    ...(input.title ? { title: input.title } : {}),
    locations: {
      fragments,
      position: pageIndex + 1,
      ...(totalProgression != null ? { totalProgression } : {}),
      otherLocations: {
        pageIndex,
        ...(input.totalPages != null && input.totalPages > 0
          ? { totalPages: Math.floor(input.totalPages) }
          : {}),
        ...(input.pageHalf === "left" || input.pageHalf === "right"
          ? { pageHalf: input.pageHalf }
          : {}),
        ...(input.viewportOffsetY != null
          ? { viewportOffsetY: Math.max(0, Math.min(1, input.viewportOffsetY)) }
          : {}),
        ...(input.contentRevision
          ? { contentRevision: input.contentRevision }
          : {}),
        ...(input.resourceFingerprint
          ? { resourceFingerprint: input.resourceFingerprint }
          : {}),
      },
    },
  };
}

export function temporalLocator(input: {
  positionSeconds: number;
  durationSeconds?: number;
  href?: string;
  mediaType?: string;
  title?: string;
  trackIndex?: number;
  chapterIndex?: number;
  editionId?: string;
  totalProgression?: number;
  contentRevision?: string;
}): CanonicalLocator {
  const safePos = Math.max(
    0,
    Number.isFinite(input.positionSeconds) ? input.positionSeconds : 0,
  );
  const safeDur =
    input.durationSeconds != null &&
    Number.isFinite(input.durationSeconds) &&
    input.durationSeconds > 0
      ? input.durationSeconds
      : undefined;
  const computedProg =
    safeDur != null ? Math.max(0, Math.min(1, safePos / safeDur)) : undefined;
  const totalProgression =
    input.totalProgression != null
      ? Math.max(0, Math.min(1, input.totalProgression))
      : computedProg;

  return {
    href: input.href ?? MEDIA_LOCATOR_HREF,
    type: input.mediaType ?? "audio/mp4",
    ...(input.title ? { title: input.title } : {}),
    locations: {
      fragments: [buildMediaTemporalFragment(safePos)],
      ...(computedProg != null ? { progression: computedProg } : {}),
      ...(totalProgression != null ? { totalProgression } : {}),
      otherLocations: {
        ...(safeDur != null ? { durationSeconds: safeDur } : {}),
        ...(input.trackIndex != null && input.trackIndex >= 0
          ? { trackIndex: Math.floor(input.trackIndex) }
          : {}),
        ...(input.chapterIndex != null && input.chapterIndex >= 0
          ? { chapterIndex: Math.floor(input.chapterIndex) }
          : {}),
        ...(input.editionId ? { editionId: input.editionId } : {}),
        ...(input.contentRevision
          ? { contentRevision: input.contentRevision }
          : {}),
      },
    },
  };
}

export function epubLocator(input: {
  href: string;
  cfi?: string;
  resourceFragment?: string;
  fragments?: string[];
  progression?: number;
  totalProgression?: number;
  position?: number;
  title?: string;
  text?: CanonicalLocatorText;
  cssSelector?: string;
  spineIndex?: number;
  contentRevision?: string;
  resourceFingerprint?: string;
}): CanonicalLocator {
  const fragments: string[] = [];
  if (input.cfi) {
    const frag = serializeEpubCfiFragmentSafe(input.cfi);
    if (frag) fragments.push(frag);
  }
  if (input.resourceFragment) {
    const norm = normalizeUriFragmentSafe(input.resourceFragment);
    if (norm && !fragments.includes(norm)) fragments.push(norm);
  }
  for (const raw of input.fragments ?? []) {
    const norm = normalizeUriFragmentSafe(raw);
    if (norm && !fragments.includes(norm)) fragments.push(norm);
  }
  if (input.text?.highlight) {
    const textFrag = buildTextDirectiveFragment({
      before: input.text.before,
      highlight: input.text.highlight,
      after: input.text.after,
    });
    if (textFrag && !fragments.includes(textFrag)) {
      fragments.push(textFrag);
    }
  }

  const otherLocations: CanonicalLocatorOtherLocations = {};
  if (input.cfi) otherLocations.partialCfi = input.cfi;
  if (input.cssSelector) otherLocations.cssSelector = input.cssSelector;
  if (input.spineIndex != null && input.spineIndex >= 0) {
    otherLocations.spineIndex = Math.floor(input.spineIndex);
  }
  if (input.contentRevision) {
    otherLocations.contentRevision = input.contentRevision;
  }
  if (input.resourceFingerprint) {
    otherLocations.resourceFingerprint = input.resourceFingerprint;
  }

  return {
    href: input.href,
    type: "application/xhtml+xml",
    ...(input.title ? { title: input.title } : {}),
    locations: {
      ...(fragments.length > 0 ? { fragments } : {}),
      ...(input.progression != null
        ? { progression: Math.max(0, Math.min(1, input.progression)) }
        : {}),
      ...(input.totalProgression != null
        ? { totalProgression: Math.max(0, Math.min(1, input.totalProgression)) }
        : {}),
      ...(input.position != null && input.position >= 1
        ? { position: Math.floor(input.position) }
        : {}),
      ...(Object.keys(otherLocations).length > 0 ? { otherLocations } : {}),
    },
    ...(input.text ? { text: input.text } : {}),
  };
}

/**
 * One-way conversion helper for migrations and legacy JSON payloads
 * (`ReadingLocator` / `PlaybackLocator` -> `CanonicalLocator`).
 */
export function fromLegacyLocatorJson(
  raw: Record<string, unknown>,
): CanonicalLocator | null {
  if (!raw || typeof raw !== "object") return null;

  // Already a CanonicalLocator
  if (
    typeof raw.href === "string" &&
    typeof raw.type === "string" &&
    raw.locations &&
    typeof raw.locations === "object"
  ) {
    const parsed = canonicalLocatorSchema.safeParse(raw);
    if (parsed.success) return parsed.data;
  }

  // Legacy PlaybackLocator
  if (raw.kind === "playback" || typeof raw.positionSeconds === "number") {
    const positionSeconds =
      typeof raw.positionSeconds === "number" ? raw.positionSeconds : 0;
    const durationSeconds =
      typeof raw.durationSeconds === "number" && raw.durationSeconds > 0
        ? raw.durationSeconds
        : undefined;
    const trackIndex =
      typeof raw.trackIndex === "number" && raw.trackIndex >= 0
        ? raw.trackIndex
        : undefined;
    return temporalLocator({
      positionSeconds,
      durationSeconds,
      trackIndex,
      href:
        typeof raw.href === "string" && raw.href.length > 0
          ? raw.href
          : MEDIA_LOCATOR_HREF,
      mediaType:
        typeof raw.mediaType === "string" && raw.mediaType.length > 0
          ? raw.mediaType
          : "audio/mp4",
    });
  }

  // Legacy ReadingPositionAnchor
  if (raw.kind === "resource" && typeof raw.resourceId === "string") {
    return epubLocator({
      href: raw.resourceId,
      resourceFragment:
        typeof raw.fragment === "string" ? raw.fragment : undefined,
      totalProgression:
        typeof raw.normalizedProgression === "number"
          ? raw.normalizedProgression
          : undefined,
      contentRevision:
        typeof raw.contentRevision === "string"
          ? raw.contentRevision
          : undefined,
    });
  }
  if (raw.kind === "page" && typeof raw.page === "number") {
    return pdfPageLocator({
      pageIndex: Math.max(0, Math.floor(raw.page) - 1),
      totalPages:
        typeof raw.totalPages === "number" ? raw.totalPages : undefined,
      pageLabel: typeof raw.pageLabel === "string" ? raw.pageLabel : undefined,
      viewportOffsetY:
        typeof raw.viewportOffsetY === "number"
          ? raw.viewportOffsetY
          : undefined,
      totalProgression:
        typeof raw.normalizedProgression === "number"
          ? raw.normalizedProgression
          : undefined,
      contentRevision:
        typeof raw.contentRevision === "string"
          ? raw.contentRevision
          : undefined,
      resourceFingerprint:
        typeof raw.resourceFingerprint === "string"
          ? raw.resourceFingerprint
          : undefined,
      href: typeof raw.resourceId === "string" ? raw.resourceId : undefined,
    });
  }
  if (raw.kind === "temporal" && typeof raw.seconds === "number") {
    return temporalLocator({
      positionSeconds: raw.seconds,
      durationSeconds:
        typeof raw.durationSeconds === "number"
          ? raw.durationSeconds
          : undefined,
    });
  }
  if (raw.kind === "chapter" && typeof raw.label === "string") {
    return physicalLocator({
      chapter: raw.label,
      totalProgression:
        typeof raw.normalizedProgression === "number"
          ? raw.normalizedProgression
          : undefined,
    });
  }
  if (raw.kind === "percentage" && typeof raw.value === "number") {
    return physicalLocator({
      totalProgression: Math.max(0, Math.min(1, raw.value / 100)),
    });
  }

  // Legacy ReadingLocator
  const legacyType = typeof raw.type === "string" ? raw.type : "epub-cfi";
  const pageIndex =
    typeof raw.pageIndex === "number"
      ? raw.pageIndex
      : typeof raw.displayPage === "number" && raw.displayPage > 0
        ? raw.displayPage - 1
        : undefined;
  const totalPages =
    typeof raw.displayTotalPages === "number" && raw.displayTotalPages > 0
      ? raw.displayTotalPages
      : undefined;
  const totalProgression =
    typeof raw.totalProgression === "number"
      ? raw.totalProgression
      : typeof raw.progression === "number"
        ? raw.progression
        : undefined;

  if (legacyType === "pdf-page" || (pageIndex != null && !raw.cfi && legacyType.includes("pdf"))) {
    return pdfPageLocator({
      pageIndex: pageIndex ?? 0,
      totalPages,
      pageLabel: typeof raw.pageLabel === "string" ? raw.pageLabel : undefined,
      viewportOffsetY:
        typeof raw.viewportOffsetY === "number"
          ? raw.viewportOffsetY
          : undefined,
      totalProgression,
      contentRevision:
        typeof raw.contentRevision === "string"
          ? raw.contentRevision
          : undefined,
      resourceFingerprint:
        typeof raw.resourceFingerprint === "string"
          ? raw.resourceFingerprint
          : undefined,
      title: typeof raw.title === "string" ? raw.title : undefined,
      href: typeof raw.href === "string" ? raw.href : undefined,
    });
  }

  if (
    legacyType === "comic-page" ||
    legacyType === "image-page" ||
    raw.pageHalf === "left" ||
    raw.pageHalf === "right"
  ) {
    return comicPageLocator({
      pageIndex: pageIndex ?? 0,
      totalPages,
      pageHalf:
        raw.pageHalf === "left" || raw.pageHalf === "right"
          ? raw.pageHalf
          : undefined,
      viewportOffsetY:
        typeof raw.viewportOffsetY === "number"
          ? raw.viewportOffsetY
          : undefined,
      totalProgression,
      contentRevision:
        typeof raw.contentRevision === "string"
          ? raw.contentRevision
          : undefined,
      resourceFingerprint:
        typeof raw.resourceFingerprint === "string"
          ? raw.resourceFingerprint
          : undefined,
      title: typeof raw.title === "string" ? raw.title : undefined,
      href: typeof raw.href === "string" ? raw.href : undefined,
    });
  }

  if (legacyType === "manual-page") {
    return physicalLocator({
      page: pageIndex != null ? pageIndex + 1 : undefined,
      totalPages,
      chapter: typeof raw.title === "string" ? raw.title : undefined,
      totalProgression,
    });
  }

  if (legacyType === "manual-chapter" || legacyType === "manual-percentage") {
    return physicalLocator({
      chapter: typeof raw.title === "string" ? raw.title : undefined,
      totalProgression,
    });
  }

  return epubLocator({
    href:
      typeof raw.href === "string" && raw.href.length > 0
        ? raw.href
        : "epub-publication",
    cfi: typeof raw.cfi === "string" ? raw.cfi : undefined,
    resourceFragment:
      typeof raw.resourceFragment === "string"
        ? raw.resourceFragment
        : undefined,
    progression:
      typeof raw.progression === "number" ? raw.progression : undefined,
    totalProgression:
      typeof raw.totalProgression === "number"
        ? raw.totalProgression
        : undefined,
    position:
      typeof raw.position === "number" && raw.position >= 1
        ? raw.position
        : undefined,
    title: typeof raw.title === "string" ? raw.title : undefined,
    text:
      raw.locatorText && typeof raw.locatorText === "object"
        ? (canonicalLocatorTextSchema.safeParse(raw.locatorText).data ??
          undefined)
        : undefined,
    contentRevision:
      typeof raw.contentRevision === "string"
        ? raw.contentRevision
        : undefined,
    resourceFingerprint:
      typeof raw.resourceFingerprint === "string"
        ? raw.resourceFingerprint
        : undefined,
  });
}
