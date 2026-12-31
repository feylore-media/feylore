import {
  CharacterRange,
  MediaDimensions,
  MediaSpatialDimension,
  MediaTemporalDimension,
  TextDirective,
  UriFragment,
  type FragmentIdentifierKind,
} from "@storyteller-platform/uri-fragment";

export type { FragmentIdentifierKind };

/**
 * Error-safe parser over `@storyteller-platform/uri-fragment`.
 * Never throws on malformed client or external fragments.
 */
export function tryParseUriFragment(
  raw: string | null | undefined,
): UriFragment | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  try {
    const withHash = trimmed.startsWith("#") ? trimmed : `#${trimmed}`;
    const parsed = new UriFragment(withHash);
    // Guard against unclosed epubcfi(...) / xpointer(...) silently falling back to anchor
    if (
      parsed.identifier?.kind === "anchor" &&
      /^(epubcfi|xpointer)\(/i.test(parsed.identifier.value)
    ) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

/**
 * Normalize a URI fragment string without a leading `#`.
 * Returns `null` when the fragment cannot be parsed cleanly.
 */
export function normalizeUriFragmentSafe(
  raw: string | null | undefined,
): string | null {
  const parsed = tryParseUriFragment(raw);
  if (!parsed) return null;
  const serialized = parsed.toString().replace(/^#/, "");
  return serialized.length > 0 ? serialized : null;
}

export function uriFragmentKind(
  raw: string | null | undefined,
): FragmentIdentifierKind | null {
  const parsed = tryParseUriFragment(raw);
  return parsed?.identifier?.kind ?? null;
}

export function serializeEpubCfiFragmentSafe(cfi: string): string | null {
  const trimmed = cfi.trim();
  if (!trimmed) return null;
  const candidate = trimmed.startsWith("#")
    ? trimmed
    : trimmed.startsWith("epubcfi(")
      ? `#${trimmed}`
      : `#epubcfi(${trimmed})`;
  const parsed = tryParseUriFragment(candidate);
  if (parsed?.identifier?.kind !== "epubcfi") return null;
  return parsed.toString().replace(/^#/, "");
}

export function epubCfiFromFragmentSafe(fragment: string): string | null {
  const parsed = tryParseUriFragment(fragment);
  if (parsed?.identifier?.kind !== "epubcfi") return null;
  return `epubcfi(${parsed.identifier.path})`;
}

export function buildXPointerFragment(expression: string): string | null {
  const trimmed = expression.trim();
  if (!trimmed) return null;
  const normalized = trimmed.startsWith("xpointer(")
    ? trimmed
    : `xpointer(${trimmed})`;
  const parsed = tryParseUriFragment(normalized);
  if (parsed?.identifier?.kind === "xpointer") {
    return parsed.toString().replace(/^#/, "");
  }
  return normalized;
}

export function parseXPointerFragment(fragment: string): string | null {
  const parsed = tryParseUriFragment(fragment);
  if (parsed?.identifier?.kind === "xpointer") {
    return parsed.identifier.expression;
  }
  const match = /^#?xpointer\((.+)\)$/i.exec(fragment.trim());
  return match ? match[1]! : null;
}

export function buildMediaTemporalFragment(
  startSeconds: number,
  endSeconds?: number,
): string {
  const safeStart = Math.max(
    0,
    Number.isFinite(startSeconds) ? startSeconds : 0,
  );
  const roundedStart = Number(safeStart.toFixed(3));
  if (
    endSeconds != null &&
    Number.isFinite(endSeconds) &&
    endSeconds > safeStart
  ) {
    const roundedEnd = Number(endSeconds.toFixed(3));
    return `t=${roundedStart},${roundedEnd}`;
  }
  return `t=${roundedStart}`;
}

export function parseMediaTemporalFragment(
  fragment: string,
): { startSeconds: number; endSeconds?: number } | null {
  const parsed = tryParseUriFragment(fragment);
  if (
    parsed?.identifier?.kind === "media" &&
    parsed.identifier.media.temporal
  ) {
    const t = parsed.identifier.media.temporal;
    const start = t.parsedTimeStart;
    if (!Number.isFinite(start) || start < 0) return null;
    const end = t.parsedTimeEnd;
    return end != null && Number.isFinite(end) && end >= start
      ? { startSeconds: start, endSeconds: end }
      : { startSeconds: start };
  }
  return null;
}

export function buildComicHalfSpatialFragment(
  half: "left" | "right",
  readingDirection: "ltr" | "rtl" = "ltr",
): string {
  // Keep x coordinate literal to the physical image side (left=0, right=50).
  void readingDirection;
  const x = half === "left" ? 0 : 50;
  const dim = new MediaDimensions([
    ["xywh", new MediaSpatialDimension(`percent:${x},0,50,100`).toString()],
  ]);
  const frag = new UriFragment();
  frag.setIdentifier("media", { media: dim });
  return frag.toString().replace(/^#/, "");
}

export function parseComicHalfSpatialFragment(
  fragment: string,
): "left" | "right" | null {
  const parsed = tryParseUriFragment(fragment);
  const spatial =
    parsed?.identifier?.kind === "media"
      ? parsed.identifier.media.spatial
      : undefined;
  if (!spatial || spatial.unit !== "percent") return null;
  if (spatial.width <= 55 && spatial.yCoord === 0 && spatial.height >= 95) {
    if (spatial.xCoord <= 5) return "left";
    if (spatial.xCoord >= 45 && spatial.xCoord <= 55) return "right";
  }
  return null;
}

export function buildPageFragment(pageNumberOneBased: number): string {
  const p = Math.max(1, Math.floor(pageNumberOneBased));
  return `page=${p}`;
}

export function parsePageFragment(fragment: string): number | null {
  const match = /^#?page=(\d+)$/i.exec(fragment.trim());
  if (!match) return null;
  const num = Number.parseInt(match[1]!, 10);
  return Number.isFinite(num) && num >= 1 ? num : null;
}

export function buildCharRangeFragment(offset: number, end?: number): string {
  const safeOffset = Math.max(0, Math.floor(offset));
  const spec =
    end != null && Number.isFinite(end) && end > safeOffset
      ? `${safeOffset},${Math.floor(end)}`
      : `${safeOffset}`;
  const range = new CharacterRange(spec);
  const frag = new UriFragment();
  frag.setIdentifier("char", { range });
  return frag.toString().replace(/^#/, "");
}

export function parseCharRangeFragment(
  fragment: string,
): { offset: number; end?: number } | null {
  const parsed = tryParseUriFragment(fragment);
  if (parsed?.identifier?.kind !== "char") return null;
  const { offset, end } = parsed.identifier.range;
  return end != null ? { offset, end } : { offset };
}

export function buildTextDirectiveFragment(input: {
  before?: string;
  highlight: string;
  after?: string;
}): string | null {
  const highlight = input.highlight.trim();
  if (!highlight) return null;
  const encode = (s: string) =>
    encodeURIComponent(s).replace(/-/g, "%2D").replace(/,/g, "%2C");
  const parts: string[] = [];
  if (input.before?.trim()) parts.push(`${encode(input.before.trim())}-`);
  parts.push(encode(highlight));
  if (input.after?.trim()) parts.push(`-${encode(input.after.trim())}`);
  return `:~:text=${parts.join(",")}`;
}

export function parseTextDirectiveFragment(
  fragment: string,
): { before?: string; highlight: string; after?: string } | null {
  const parsed = tryParseUriFragment(fragment);
  const first: TextDirective | undefined = parsed?.directive?.text?.[0];
  if (!first) return null;
  return {
    ...(first.decodedPrefix ? { before: first.decodedPrefix } : {}),
    highlight: first.decodedTextStart,
    ...(first.decodedSuffix ? { after: first.decodedSuffix } : {}),
  };
}

export function buildAnchorFragment(id: string): string | null {
  const trimmed = id.trim().replace(/^#/, "");
  if (!trimmed) return null;
  const parsed = tryParseUriFragment(`#${trimmed}`);
  if (parsed?.identifier?.kind === "anchor") {
    return parsed.identifier.value;
  }
  return trimmed;
}

export function createTemporalDimension(
  startSeconds: number,
  endSeconds?: number,
): MediaTemporalDimension {
  return new MediaTemporalDimension(
    buildMediaTemporalFragment(startSeconds, endSeconds).replace(/^t=/, ""),
  );
}
