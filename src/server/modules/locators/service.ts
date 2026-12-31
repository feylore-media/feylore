import { createHash } from "node:crypto";
import {
  comicPageLocator,
  compareCanonicalLocators,
  deriveCanonicalTotalProgression,
  extractPageHalf,
  extractPageIndex,
  extractTemporalSeconds,
  normalizeCanonicalLocator,
  pdfPageLocator,
  replaceCanonicalLocator,
  temporalLocator,
  toInteroperableUri,
  type CanonicalLocator,
  type LocatorComparisonResult,
  type MappingQuality,
} from "../../../shared/locator/index.js";
import {
  canonicalToKoreaderXPointer,
  convertEpubMediaOverlayLocator,
  convertEpubToEpubLocator,
  koreaderXPointerToCanonical,
  matchPageListToPdfLabel,
  type LocatorConversionResult,
} from "./epub-converter.js";

export interface TrackDurationEntry {
  trackIndex: number;
  durationSeconds: number | null;
  href?: string;
}

export interface ComicPageLineageMap {
  /** Source 0-based pageIndex -> target 0-based pageIndex (null if excluded). */
  sourceToTarget: Map<number, number | null>;
  targetTotalPages: number;
  isReorderedOrSplit: boolean;
}

export interface CtcAlignmentInterval {
  epubHref: string;
  charStart: number;
  charEnd: number;
  audioStartSeconds: number;
  audioEndSeconds: number;
}

export interface CtcAlignmentManifest {
  epubContentRevision: string;
  audioContentRevision: string;
  intervals: CtcAlignmentInterval[];
}

export interface UserConfirmedAnchorMapping {
  sourceAnchorHash: string;
  targetRepresentationId: string;
  targetContentRevision: string | null;
  targetLocator: CanonicalLocator;
  confirmedByUserId: string;
  confirmedAt: string;
}

/**
 * Single shared LocatorService reusable across native readers, players,
 * external sync adapters, bookmarks, highlights, annotations, quotes,
 * Journal navigation, consumption history, and Club spoiler boundaries.
 */
export class LocatorService {
  private readonly cache = new Map<string, LocatorConversionResult>();
  private readonly maxCacheEntries: number;

  constructor(options?: { maxCacheEntries?: number }) {
    this.maxCacheEntries = options?.maxCacheEntries ?? 1024;
  }

  normalize(locator: CanonicalLocator): CanonicalLocator {
    return normalizeCanonicalLocator(locator);
  }

  replace(
    existing: CanonicalLocator | null | undefined,
    incoming: CanonicalLocator,
  ): CanonicalLocator {
    return replaceCanonicalLocator(existing, incoming);
  }

  toUri(locator: CanonicalLocator): { href: string; fragment: string | null } {
    return toInteroperableUri(locator);
  }

  compare(
    a: CanonicalLocator,
    b: CanonicalLocator,
    options?: {
      readingDirection?: "ltr" | "rtl";
      sameRepresentation?: boolean;
    },
  ): LocatorComparisonResult {
    return compareCanonicalLocators(a, b, options);
  }

  hashLocator(locator: CanonicalLocator): string {
    return createHash("sha256")
      .update(JSON.stringify(normalizeCanonicalLocator(locator)))
      .digest("hex");
  }

  /** Convert multi-file `(trackIndex, offsetSeconds)` into cumulative `t=seconds`. */
  trackOffsetToCumulative(
    tracks: TrackDurationEntry[],
    trackIndex: number,
    offsetSeconds: number,
    options?: { href?: string; mediaType?: string },
  ): LocatorConversionResult {
    let prefix = 0;
    let totalDuration = 0;
    let allKnown = true;

    for (const track of tracks) {
      if (track.durationSeconds == null || track.durationSeconds <= 0) {
        allKnown = false;
        break;
      }
      if (track.trackIndex < trackIndex) {
        prefix += track.durationSeconds;
      }
      totalDuration += track.durationSeconds;
    }

    if (!allKnown) {
      return {
        locator: null,
        mappingQuality: "unavailable",
        strategy: "audio_track_duration_incomplete",
        reason: "One or more preceding track durations are unknown",
      };
    }

    const cumulative = Math.max(0, prefix + Math.max(0, offsetSeconds));
    return {
      locator: temporalLocator({
        positionSeconds: cumulative,
        durationSeconds: totalDuration > 0 ? totalDuration : undefined,
        trackIndex,
        href: options?.href,
        mediaType: options?.mediaType,
      }),
      mappingQuality: "exact",
      strategy: "audio_track_prefix_sum",
    };
  }

  /** Convert cumulative `t=seconds` back into `(trackIndex, offsetSeconds)`. */
  cumulativeToTrackOffset(
    tracks: TrackDurationEntry[],
    cumulativeSeconds: number,
  ): {
    trackIndex: number | null;
    offsetSeconds: number | null;
    mappingQuality: MappingQuality;
    strategy: string;
  } {
    const safeTarget = Math.max(0, cumulativeSeconds);
    let cursor = 0;
    for (const track of tracks) {
      if (track.durationSeconds == null || track.durationSeconds <= 0) {
        return {
          trackIndex: null,
          offsetSeconds: null,
          mappingQuality: "unavailable",
          strategy: "audio_track_duration_incomplete",
        };
      }
      const next = cursor + track.durationSeconds;
      if (safeTarget < next || track === tracks[tracks.length - 1]) {
        return {
          trackIndex: track.trackIndex,
          offsetSeconds: Math.max(
            0,
            Math.min(track.durationSeconds, safeTarget - cursor),
          ),
          mappingQuality: "exact",
          strategy: "audio_cumulative_to_track_offset",
        };
      }
      cursor = next;
    }
    return {
      trackIndex: null,
      offsetSeconds: null,
      mappingQuality: "unavailable",
      strategy: "audio_tracks_empty",
    };
  }

  /** Convert comic archive page locator across a verified conversion lineage map. */
  convertComicPageByLineage(
    sourceLocator: CanonicalLocator,
    lineage: ComicPageLineageMap,
    options?: { targetContentRevision?: string; targetHref?: string },
  ): LocatorConversionResult {
    const sourcePage = extractPageIndex(sourceLocator);
    if (sourcePage == null) {
      return {
        locator: null,
        mappingQuality: "unavailable",
        strategy: "comic_source_page_missing",
      };
    }
    const mapped = lineage.sourceToTarget.get(sourcePage);
    if (mapped == null) {
      return {
        locator: null,
        mappingQuality: "unavailable",
        strategy: "comic_page_excluded_or_unmapped",
      };
    }
    return {
      locator: comicPageLocator({
        pageIndex: mapped,
        totalPages: lineage.targetTotalPages,
        pageHalf: extractPageHalf(sourceLocator),
        viewportOffsetY:
          sourceLocator.locations.otherLocations?.viewportOffsetY,
        contentRevision: options?.targetContentRevision,
        href: options?.targetHref,
      }),
      mappingQuality: lineage.isReorderedOrSplit ? "verified" : "exact",
      strategy: "comic_lineage_page_remap",
    };
  }

  /**
   * Convert audiobook multi-file <-> M4B timeline when duration matches within tolerance.
   */
  convertAudiobookByLineage(
    sourceLocator: CanonicalLocator,
    sourceTotalDurationSeconds: number,
    targetTotalDurationSeconds: number,
    options?: { toleranceSeconds?: number; targetContentRevision?: string },
  ): LocatorConversionResult {
    const tolerance = options?.toleranceSeconds ?? 1;
    const seconds = extractTemporalSeconds(sourceLocator);
    if (seconds == null) {
      return {
        locator: null,
        mappingQuality: "unavailable",
        strategy: "audiobook_temporal_missing",
      };
    }
    if (
      Math.abs(sourceTotalDurationSeconds - targetTotalDurationSeconds) >
      tolerance
    ) {
      return {
        locator: temporalLocator({
          positionSeconds:
            sourceTotalDurationSeconds > 0
              ? (seconds / sourceTotalDurationSeconds) *
                targetTotalDurationSeconds
              : seconds,
          durationSeconds: targetTotalDurationSeconds,
          contentRevision: options?.targetContentRevision,
        }),
        mappingQuality: "approximate",
        strategy: "audiobook_duration_mismatch_ratio",
        reason: "Source and target durations differ beyond tolerance",
      };
    }
    return {
      locator: temporalLocator({
        positionSeconds: seconds,
        durationSeconds: targetTotalDurationSeconds,
        contentRevision: options?.targetContentRevision,
      }),
      mappingQuality: "exact",
      strategy: "audiobook_m4b_lineage_exact",
    };
  }

  /** Lookup verified Storyteller CTC alignment interval (strictly revision-checked). */
  convertByCtcAlignment(
    sourceLocator: CanonicalLocator,
    manifest: CtcAlignmentManifest,
    direction: "epub_to_audio" | "audio_to_epub",
    currentSourceRevision: string,
    currentTargetRevision: string,
  ): LocatorConversionResult {
    if (direction === "epub_to_audio") {
      if (
        manifest.epubContentRevision !== currentSourceRevision ||
        manifest.audioContentRevision !== currentTargetRevision
      ) {
        return {
          locator: null,
          mappingQuality: "unavailable",
          strategy: "ctc_alignment_revision_mismatch",
        };
      }
      const charFrag = sourceLocator.locations.fragments?.find((f) =>
        f.startsWith("char="),
      );
      const charOffset = charFrag
        ? Number.parseInt(charFrag.replace(/^char=/, "").split(",")[0]!, 10)
        : null;
      if (charOffset == null || !Number.isFinite(charOffset)) {
        return {
          locator: null,
          mappingQuality: "unavailable",
          strategy: "ctc_char_offset_missing",
        };
      }
      const hit = manifest.intervals.find(
        (iv) =>
          iv.epubHref === sourceLocator.href &&
          charOffset >= iv.charStart &&
          charOffset <= iv.charEnd,
      );
      if (!hit) {
        return {
          locator: null,
          mappingQuality: "unavailable",
          strategy: "ctc_interval_not_covered",
        };
      }
      return {
        locator: temporalLocator({
          positionSeconds: hit.audioStartSeconds,
          contentRevision: currentTargetRevision,
        }),
        mappingQuality: "verified",
        strategy: "storyteller_ctc_alignment",
      };
    }

    if (
      manifest.audioContentRevision !== currentSourceRevision ||
      manifest.epubContentRevision !== currentTargetRevision
    ) {
      return {
        locator: null,
        mappingQuality: "unavailable",
        strategy: "ctc_alignment_revision_mismatch",
      };
    }
    const seconds = extractTemporalSeconds(sourceLocator);
    if (seconds == null) {
      return {
        locator: null,
        mappingQuality: "unavailable",
        strategy: "ctc_temporal_missing",
      };
    }
    const hit = manifest.intervals.find(
      (iv) => seconds >= iv.audioStartSeconds && seconds <= iv.audioEndSeconds,
    );
    if (!hit) {
      return {
        locator: null,
        mappingQuality: "unavailable",
        strategy: "ctc_interval_not_covered",
      };
    }
    return {
      locator: normalizeCanonicalLocator({
        href: hit.epubHref,
        type: "application/xhtml+xml",
        locations: {
          fragments: [`char=${hit.charStart}`],
          otherLocations: { contentRevision: currentTargetRevision },
        },
      }),
      mappingQuality: "verified",
      strategy: "storyteller_ctc_alignment",
    };
  }

  /**
   * Lookup a point-specific user-confirmed anchor mapping.
   * Never promotes the whole Work to automatic reliable conversion.
   */
  resolveUserConfirmedMapping(
    sourceLocator: CanonicalLocator,
    mappings: UserConfirmedAnchorMapping[],
    targetRepresentationId: string,
    targetContentRevision: string | null,
  ): LocatorConversionResult {
    const hash = this.hashLocator(sourceLocator);
    const hit = mappings.find(
      (m) =>
        m.sourceAnchorHash === hash &&
        m.targetRepresentationId === targetRepresentationId &&
        (m.targetContentRevision == null ||
          m.targetContentRevision === targetContentRevision),
    );
    if (!hit) {
      return {
        locator: null,
        mappingQuality: "unavailable",
        strategy: "user_confirmed_anchor_not_found",
      };
    }
    return {
      locator: normalizeCanonicalLocator(hit.targetLocator),
      mappingQuality: "user_confirmed",
      strategy: "user_confirmed_point_anchor",
    };
  }

  /**
   * Suggestion-only approximate progression mapping.
   * Callers MUST NOT auto-overwrite exact native resume positions with this result.
   */
  suggestApproximateMapping(
    sourceLocator: CanonicalLocator,
    target: {
      kind: "pdf" | "temporal" | "physical";
      totalPages?: number;
      durationSeconds?: number;
      isEquivalentWork: boolean;
      contentRevision?: string;
    },
  ): LocatorConversionResult {
    if (!target.isEquivalentWork) {
      return {
        locator: null,
        mappingQuality: "unavailable",
        strategy: "non_equivalent_work_rejected",
        reason: "Adaptations and unrelated Works cannot be mapped",
      };
    }
    const prog = deriveCanonicalTotalProgression(sourceLocator);
    if (prog == null) {
      return {
        locator: null,
        mappingQuality: "unavailable",
        strategy: "source_progression_missing",
      };
    }
    if (target.kind === "pdf" && target.totalPages && target.totalPages > 0) {
      const pageIndex = Math.max(
        0,
        Math.min(target.totalPages - 1, Math.floor(prog * target.totalPages)),
      );
      return {
        locator: pdfPageLocator({
          pageIndex,
          totalPages: target.totalPages,
          totalProgression: prog,
          contentRevision: target.contentRevision,
        }),
        mappingQuality: "approximate",
        strategy: "progression_ratio_suggestion_only",
      };
    }
    if (
      target.kind === "temporal" &&
      target.durationSeconds &&
      target.durationSeconds > 0
    ) {
      return {
        locator: temporalLocator({
          positionSeconds: prog * target.durationSeconds,
          durationSeconds: target.durationSeconds,
          totalProgression: prog,
          contentRevision: target.contentRevision,
        }),
        mappingQuality: "approximate",
        strategy: "progression_ratio_suggestion_only",
      };
    }
    return {
      locator: null,
      mappingQuality: "unavailable",
      strategy: "target_extent_missing",
    };
  }

  /** Cached conversion wrappers for EPUB operations. */
  async fromKoreaderXPointer(
    epubBytes: Uint8Array,
    rawXPointer: string,
    options?: {
      representationId?: string;
      contentRevision?: string;
      percentage?: number;
    },
  ): Promise<LocatorConversionResult> {
    const cacheKey =
      options?.representationId && options?.contentRevision
        ? `ko2c:${options.representationId}:${options.contentRevision}:${rawXPointer}`
        : null;
    if (cacheKey && this.cache.has(cacheKey)) {
      return this.cache.get(cacheKey)!;
    }
    const result = await koreaderXPointerToCanonical(
      epubBytes,
      rawXPointer,
      options,
    );
    if (cacheKey) this.putCache(cacheKey, result);
    return result;
  }

  async toKoreaderXPointer(epubBytes: Uint8Array, locator: CanonicalLocator) {
    return canonicalToKoreaderXPointer(epubBytes, locator);
  }

  async convertEpub(
    targetEpubBytes: Uint8Array,
    sourceLocator: CanonicalLocator,
    options?: {
      targetRepresentationId?: string;
      targetContentRevision?: string;
    },
  ): Promise<LocatorConversionResult> {
    const cacheKey =
      options?.targetRepresentationId && options?.targetContentRevision
        ? `e2e:${this.hashLocator(sourceLocator)}:${options.targetRepresentationId}:${options.targetContentRevision}`
        : null;
    if (cacheKey && this.cache.has(cacheKey)) {
      return this.cache.get(cacheKey)!;
    }
    const result = await convertEpubToEpubLocator(
      targetEpubBytes,
      sourceLocator,
      options,
    );
    if (cacheKey) this.putCache(cacheKey, result);
    return result;
  }

  async convertMediaOverlay(
    epubBytes: Uint8Array,
    sourceLocator: CanonicalLocator,
    direction: "text_to_audio" | "audio_to_text",
  ): Promise<LocatorConversionResult> {
    return convertEpubMediaOverlayLocator(epubBytes, sourceLocator, direction);
  }

  matchPageListPdf(
    pageList: Array<{ label: string; href: string }>,
    pdfPages: Array<{ pageIndex: number; pageLabel?: string }>,
    input:
      | { direction: "epub_to_pdf"; epubHref: string }
      | { direction: "pdf_to_epub"; pdfPageIndex: number },
  ) {
    return matchPageListToPdfLabel(pageList, pdfPages, input);
  }

  private putCache(key: string, value: LocatorConversionResult) {
    if (this.cache.size >= this.maxCacheEntries) {
      const oldestKey = this.cache.keys().next().value;
      if (oldestKey) this.cache.delete(oldestKey);
    }
    this.cache.set(key, value);
  }
}
