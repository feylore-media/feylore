import {
  buildTextDirectiveFragment,
  epubCfiFromFragmentSafe,
  normalizeUriFragmentSafe,
  parseCharRangeFragment,
  parseComicHalfSpatialFragment,
  parseMediaTemporalFragment,
  parsePageFragment,
} from "./fragments.js";
import type { CanonicalLocator } from "./schema.js";

export type LocatorComparisonResult =
  "before" | "equal" | "after" | "incomparable";

/**
 * Normalize a CanonicalLocator:
 * - Clamps progression and totalProgression to [0..1].
 * - Deduplicates and normalizes URI fragments via `@storyteller-platform/uri-fragment`.
 * - Ensures `text.highlight` has a matching `:~:text=` directive when present.
 * - Drops invalid/malformed fragments safely without throwing.
 */
export function normalizeCanonicalLocator(
  locator: CanonicalLocator,
): CanonicalLocator {
  const fragments: string[] = [];
  for (const raw of locator.locations.fragments ?? []) {
    const norm = normalizeUriFragmentSafe(raw);
    if (norm && !fragments.includes(norm)) {
      fragments.push(norm);
    } else if (!norm) {
      // Preserve simple key=value fragments like page=N or custom valid tokens
      const trimmed = raw.trim().replace(/^#/, "");
      if (
        /^page=\d+$/i.test(trimmed) &&
        !fragments.includes(trimmed.toLowerCase())
      ) {
        fragments.push(trimmed.toLowerCase());
      }
    }
  }

  if (locator.text?.highlight) {
    const textFrag = buildTextDirectiveFragment({
      before: locator.text.before,
      highlight: locator.text.highlight,
      after: locator.text.after,
    });
    if (textFrag && !fragments.includes(textFrag)) {
      fragments.push(textFrag);
    }
  }

  const progression =
    locator.locations.progression != null
      ? Math.max(0, Math.min(1, locator.locations.progression))
      : undefined;
  const totalProgression =
    locator.locations.totalProgression != null
      ? Math.max(0, Math.min(1, locator.locations.totalProgression))
      : undefined;

  const other = locator.locations.otherLocations
    ? { ...locator.locations.otherLocations }
    : undefined;
  if (other?.pageHalf === null) delete other.pageHalf;
  if (other?.viewportOffsetY === null) delete other.viewportOffsetY;
  if (other?.viewportOffsetY != null) {
    other.viewportOffsetY = Math.max(0, Math.min(1, other.viewportOffsetY));
  }

  return {
    href: locator.href.trim(),
    type: locator.type.trim(),
    ...(locator.title ? { title: locator.title } : {}),
    locations: {
      ...(fragments.length > 0 ? { fragments } : {}),
      ...(progression != null ? { progression } : {}),
      ...(totalProgression != null ? { totalProgression } : {}),
      ...(locator.locations.position != null && locator.locations.position >= 1
        ? { position: Math.floor(locator.locations.position) }
        : {}),
      ...(other && Object.keys(other).length > 0
        ? { otherLocations: other }
        : {}),
    },
    ...(locator.text ? { text: { ...locator.text } } : {}),
  };
}

/**
 * Safely replace/update a locator without inheriting stale sub-fragments
 * from a previous chapter or page. Fixes the legacy `mergeReadingLocators`
 * corruption bug where jumping backward kept the old chapter's CFI.
 */
export function replaceCanonicalLocator(
  existing: CanonicalLocator | null | undefined,
  incoming: CanonicalLocator,
): CanonicalLocator {
  const normIncoming = normalizeCanonicalLocator(incoming);
  if (!existing) return normIncoming;
  const normExisting = normalizeCanonicalLocator(existing);

  const sameResource = normExisting.href === normIncoming.href;
  const existingPage = extractPageIndex(normExisting);
  const incomingPage = extractPageIndex(normIncoming);
  const samePage =
    existingPage != null &&
    incomingPage != null &&
    existingPage === incomingPage;

  // If the resource or page changed, NEVER inherit previous fragments/offsets/title.
  if (!sameResource || (incomingPage != null && !samePage)) {
    return normIncoming;
  }

  const mergedOther = {
    ...(normExisting.locations.otherLocations ?? {}),
    ...(normIncoming.locations.otherLocations ?? {}),
  };
  if (incoming.locations.otherLocations?.pageHalf === null) {
    delete mergedOther.pageHalf;
  }
  if (incoming.locations.otherLocations?.viewportOffsetY === null) {
    delete mergedOther.viewportOffsetY;
  }

  return normalizeCanonicalLocator({
    href: normIncoming.href,
    type: normIncoming.type,
    title: normIncoming.title ?? normExisting.title,
    locations: {
      fragments:
        normIncoming.locations.fragments &&
        normIncoming.locations.fragments.length > 0
          ? normIncoming.locations.fragments
          : normExisting.locations.fragments,
      progression:
        normIncoming.locations.progression ??
        normExisting.locations.progression,
      totalProgression:
        normIncoming.locations.totalProgression ??
        normExisting.locations.totalProgression,
      position:
        normIncoming.locations.position ?? normExisting.locations.position,
      otherLocations:
        Object.keys(mergedOther).length > 0 ? mergedOther : undefined,
    },
    text: normIncoming.text ?? normExisting.text,
  });
}

export function toInteroperableUri(locator: CanonicalLocator): {
  href: string;
  fragment: string | null;
} {
  const norm = normalizeCanonicalLocator(locator);
  const firstFrag = norm.locations.fragments?.[0] ?? null;
  return { href: norm.href, fragment: firstFrag };
}

export function extractTemporalSeconds(
  locator: CanonicalLocator,
): number | null {
  for (const frag of locator.locations.fragments ?? []) {
    const parsed = parseMediaTemporalFragment(frag);
    if (parsed) return parsed.startSeconds;
  }
  return null;
}

export function extractPageIndex(locator: CanonicalLocator): number | null {
  if (locator.locations.otherLocations?.pageIndex != null) {
    return locator.locations.otherLocations.pageIndex;
  }
  for (const frag of locator.locations.fragments ?? []) {
    const page = parsePageFragment(frag);
    if (page != null) return page - 1;
  }
  if (
    locator.type === "application/pdf" ||
    locator.type.startsWith("image/") ||
    locator.type === "application/vnd.feylore.physical"
  ) {
    if (locator.locations.position != null && locator.locations.position >= 1) {
      return locator.locations.position - 1;
    }
  }
  return null;
}

export function extractPageHalf(
  locator: CanonicalLocator,
): "left" | "right" | null {
  const explicit = locator.locations.otherLocations?.pageHalf;
  if (explicit === "left" || explicit === "right") return explicit;
  for (const frag of locator.locations.fragments ?? []) {
    const half = parseComicHalfSpatialFragment(frag);
    if (half) return half;
  }
  return null;
}

export function extractEpubCfi(locator: CanonicalLocator): string | null {
  if (locator.locations.otherLocations?.partialCfi) {
    return locator.locations.otherLocations.partialCfi;
  }
  for (const frag of locator.locations.fragments ?? []) {
    const cfi = epubCfiFromFragmentSafe(frag);
    if (cfi) return cfi;
  }
  return null;
}

export function extractCharOffset(locator: CanonicalLocator): number | null {
  for (const frag of locator.locations.fragments ?? []) {
    const range = parseCharRangeFragment(frag);
    if (range) return range.offset;
  }
  return null;
}

export function deriveCanonicalTotalProgression(
  locator: CanonicalLocator,
): number | null {
  if (locator.locations.totalProgression != null) {
    return locator.locations.totalProgression;
  }
  if (locator.locations.progression != null) {
    return locator.locations.progression;
  }
  return null;
}

export function canonicalLocatorCompletenessScore(
  locator: CanonicalLocator,
): number {
  let score = 0;
  if (locator.href && !locator.href.startsWith("urn:feylore:")) score += 1;
  if (extractEpubCfi(locator)) score += 5;
  if (extractCharOffset(locator) != null) score += 4;
  if (extractTemporalSeconds(locator) != null) score += 4;
  if (extractPageIndex(locator) != null) score += 3;
  if (locator.locations.otherLocations?.cssSelector) score += 3;
  if (locator.locations.progression != null) score += 2;
  if (locator.locations.totalProgression != null) score += 1;
  if (locator.text?.highlight) score += 2;
  return score;
}

/**
 * Pure structural EPUB CFI comparator.
 * Compares step numbers and optional character offsets left-to-right.
 */
export function compareEpubCfi(
  a: string,
  b: string,
): "before" | "equal" | "after" | "incomparable" {
  const parseCfiSteps = (raw: string): number[] | null => {
    const stripped = raw
      .trim()
      .replace(/^#?epubcfi\(/i, "")
      .replace(/\)$/, "")
      .replace(/\[[^\]]*\]/g, "");
    if (!stripped) return null;
    const nums: number[] = [];
    const tokens = stripped.split(/[/!:]/);
    for (const tok of tokens) {
      if (!tok) continue;
      const n = Number.parseInt(tok, 10);
      if (!Number.isFinite(n)) return null;
      nums.push(n);
    }
    return nums.length > 0 ? nums : null;
  };

  const stepsA = parseCfiSteps(a);
  const stepsB = parseCfiSteps(b);
  if (!stepsA || !stepsB) return "incomparable";

  const len = Math.min(stepsA.length, stepsB.length);
  for (let i = 0; i < len; i++) {
    if (stepsA[i]! < stepsB[i]!) return "before";
    if (stepsA[i]! > stepsB[i]!) return "after";
  }
  if (stepsA.length < stepsB.length) return "before";
  if (stepsA.length > stepsB.length) return "after";
  return "equal";
}

/**
 * Semantic locator comparison.
 * Never assumes equal `totalProgression` means equal location across
 * different representations or content revisions.
 */
export function compareCanonicalLocators(
  a: CanonicalLocator,
  b: CanonicalLocator,
  options?: {
    readingDirection?: "ltr" | "rtl";
    sameRepresentation?: boolean;
  },
): LocatorComparisonResult {
  const revA = a.locations.otherLocations?.contentRevision;
  const revB = b.locations.otherLocations?.contentRevision;
  if (revA && revB && revA !== revB) {
    return "incomparable";
  }

  // Audio / Video temporal comparison
  const timeA = extractTemporalSeconds(a);
  const timeB = extractTemporalSeconds(b);
  if (timeA != null && timeB != null) {
    const trackA = a.locations.otherLocations?.trackIndex;
    const trackB = b.locations.otherLocations?.trackIndex;
    if (trackA != null && trackB != null && trackA !== trackB) {
      return trackA < trackB ? "before" : "after";
    }
    if (Math.abs(timeA - timeB) < 0.05) return "equal";
    return timeA < timeB ? "before" : "after";
  }

  // PDF / Comic / Physical page comparison
  const pageA = extractPageIndex(a);
  const pageB = extractPageIndex(b);
  if (pageA != null && pageB != null) {
    if (pageA !== pageB) return pageA < pageB ? "before" : "after";
    const halfA = extractPageHalf(a);
    const halfB = extractPageHalf(b);
    if (halfA && halfB && halfA !== halfB) {
      const rtl = options?.readingDirection === "rtl";
      const rank = (h: "left" | "right") =>
        rtl ? (h === "right" ? 0 : 1) : h === "left" ? 0 : 1;
      return rank(halfA) < rank(halfB) ? "before" : "after";
    }
    const offA = a.locations.otherLocations?.viewportOffsetY ?? 0;
    const offB = b.locations.otherLocations?.viewportOffsetY ?? 0;
    if (Math.abs(offA - offB) < 0.005) return "equal";
    return offA < offB ? "before" : "after";
  }

  // EPUB spine index comparison
  const spineA = a.locations.otherLocations?.spineIndex;
  const spineB = b.locations.otherLocations?.spineIndex;
  if (spineA != null && spineB != null && spineA !== spineB) {
    return spineA < spineB ? "before" : "after";
  }

  // Same EPUB resource comparison (CFI -> char -> progression)
  if (a.href === b.href) {
    const cfiA = extractEpubCfi(a);
    const cfiB = extractEpubCfi(b);
    if (cfiA && cfiB) {
      const cmp = compareEpubCfi(cfiA, cfiB);
      if (cmp !== "incomparable") return cmp;
    }
    const charA = extractCharOffset(a);
    const charB = extractCharOffset(b);
    if (charA != null && charB != null) {
      if (charA === charB) return "equal";
      return charA < charB ? "before" : "after";
    }
    const progA = a.locations.progression;
    const progB = b.locations.progression;
    if (progA != null && progB != null) {
      if (Math.abs(progA - progB) < 0.0005) return "equal";
      return progA < progB ? "before" : "after";
    }
    return "equal";
  }

  // Full CFI comparison across resources
  const cfiA = extractEpubCfi(a);
  const cfiB = extractEpubCfi(b);
  if (cfiA && cfiB && options?.sameRepresentation !== false) {
    return compareEpubCfi(cfiA, cfiB);
  }

  return "incomparable";
}
