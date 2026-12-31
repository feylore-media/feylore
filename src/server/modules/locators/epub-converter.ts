import { createHash } from "node:crypto";
import {
  Epub,
  MemoryAdapter,
  type Element,
  type ManifestItem,
  type Node,
} from "@storyteller/epub";
import {
  buildAnchorFragment,
  buildCharRangeFragment,
  buildMediaTemporalFragment,
  buildTextDirectiveFragment,
  buildXPointerFragment,
  epubLocator,
  extractCharOffset,
  extractEpubCfi,
  normalizeCanonicalLocator,
  parseTextDirectiveFragment,
  parseXPointerFragment,
  temporalLocator,
  type CanonicalLocator,
  type MappingQuality,
} from "../../../shared/locator/index.js";

export interface LocatorConversionResult {
  locator: CanonicalLocator | null;
  mappingQuality: MappingQuality;
  strategy: string;
  reason?: string;
}

export interface EpubSpineSummaryItem {
  spineIndex: number;
  id: string;
  href: string;
  archiveLength: number;
  startPosition: number;
  positionCount: number;
  mediaOverlayId?: string;
}

export interface EpubPositionIndex {
  spine: EpubSpineSummaryItem[];
  totalPositions: number;
  pageBreakSource: string | null;
}

const ELEMENT_NODE = 1;
const TEXT_NODE = 3;

function isElementNode(node: Node): node is Element {
  return node.nodeType === ELEMENT_NODE;
}

function isTextNode(node: Node): boolean {
  return node.nodeType === TEXT_NODE;
}

function getElementChildren(parent: Node): Element[] {
  const result: Element[] = [];
  const children = parent.childNodes;
  if (!children) return result;
  for (let i = 0; i < children.length; i++) {
    const child = children.item(i);
    if (child && isElementNode(child)) result.push(child);
  }
  return result;
}

function getDocumentRoot(doc: unknown): Element | null {
  const d = doc as { documentElement?: Element | null };
  return d?.documentElement ?? null;
}

function findBodyElement(doc: unknown): Element | null {
  const root = getDocumentRoot(doc);
  if (!root) return null;
  const tag = (root.localName ?? root.nodeName ?? "").toLowerCase();
  if (tag === "body") return root;
  const queue: Element[] = [root];
  while (queue.length > 0) {
    const el = queue.shift()!;
    const name = (el.localName ?? el.nodeName ?? "").toLowerCase();
    if (name === "body") return el;
    queue.push(...getElementChildren(el));
  }
  return root;
}

function parseSmilClockToSeconds(
  raw: string | null | undefined,
): number | null {
  if (!raw) return null;
  const s = raw.trim();
  if (!s) return null;
  if (/^\d+(\.\d+)?ms$/i.test(s)) {
    return Number.parseFloat(s) / 1000;
  }
  if (/^\d+(\.\d+)?s$/i.test(s)) {
    return Number.parseFloat(s);
  }
  if (/^\d+(\.\d+)?min$/i.test(s)) {
    return Number.parseFloat(s) * 60;
  }
  if (/^\d+(\.\d+)?h$/i.test(s)) {
    return Number.parseFloat(s) * 3600;
  }
  const parts = s.split(":").map((p) => Number.parseFloat(p));
  if (parts.some((n) => !Number.isFinite(n))) return null;
  if (parts.length === 3) return parts[0]! * 3600 + parts[1]! * 60 + parts[2]!;
  if (parts.length === 2) return parts[0]! * 60 + parts[1]!;
  if (parts.length === 1) return parts[0]!;
  return null;
}

function normalizeWhitespace(input: string): string {
  return input.replace(/\s+/g, " ").trim();
}

function hashBytes(bytes: Uint8Array | string): string {
  return createHash("sha256").update(bytes).digest("hex");
}

/**
 * Compute an EPUB CFI step path relative to the XHTML document root for a target
 * element + optional text-node child index & character offset.
 */
function buildLocalCfiFromNode(
  root: Element,
  targetElement: Element,
  textOffset?: number,
): string | null {
  const steps: number[] = [];
  let current: Element | null = targetElement;
  while (current && current !== root) {
    const parentNode: Node | null = current.parentNode;
    if (!parentNode) break;
    const siblings = getElementChildren(parentNode);
    const idx = siblings.indexOf(current);
    if (idx < 0) break;
    steps.unshift((idx + 1) * 2);
    current = isElementNode(parentNode) ? parentNode : null;
  }
  if (current !== root) return null;
  let cfi = steps.map((n) => `/${n}`).join("");
  if (textOffset != null && textOffset >= 0) {
    cfi += `/1:${textOffset}`;
  }
  return cfi;
}

function buildCssSelector(root: Element, target: Element): string {
  const parts: string[] = [];
  let current: Element | null = target;
  while (current && current !== root) {
    const tag = (current.localName ?? current.nodeName ?? "*").toLowerCase();
    const id = current.getAttribute("id");
    if (id) {
      parts.unshift(`${tag}#${id}`);
      break;
    }
    const parentNode: Node | null = current.parentNode;
    if (parentNode) {
      const sameTag = getElementChildren(parentNode).filter(
        (c) => (c.localName ?? c.nodeName ?? "").toLowerCase() === tag,
      );
      if (sameTag.length > 1) {
        const idx = sameTag.indexOf(current) + 1;
        parts.unshift(`${tag}:nth-of-type(${idx})`);
      } else {
        parts.unshift(tag);
      }
      current = isElementNode(parentNode) ? parentNode : null;
    } else {
      parts.unshift(tag);
      break;
    }
  }
  return parts.join(" > ");
}

function buildXPointerFromNode(
  root: Element,
  targetElement: Element,
  textOffset?: number,
): string | null {
  const parts: string[] = [];
  let current: Element | null = targetElement;
  while (current && current !== root) {
    const tag = (current.localName ?? current.nodeName ?? "*").toLowerCase();
    const parentNode: Node | null = current.parentNode;
    if (!parentNode) break;
    const sameTag = getElementChildren(parentNode).filter(
      (c) => (c.localName ?? c.nodeName ?? "").toLowerCase() === tag,
    );
    const idx = sameTag.indexOf(current) + 1;
    parts.unshift(
      tag === "body" && sameTag.length === 1 && current.parentNode === root
        ? "body"
        : `${tag}[${idx}]`,
    );
    current = isElementNode(parentNode) ? parentNode : null;
  }
  if (current !== root) return null;
  const rootTag = (root.localName ?? root.nodeName ?? "html").toLowerCase();
  const base = `/${rootTag}${parts.length > 0 ? "/" + parts.join("/") : ""}`;
  return textOffset != null && textOffset >= 0
    ? `${base}/text().${textOffset}`
    : base;
}

function findNearestAncestorId(root: Element, target: Element): string | null {
  let current: Element | null = target;
  while (current && current !== root) {
    const id = current.getAttribute("id");
    if (id) return id;
    const p: Node | null = current.parentNode;
    current = p && isElementNode(p) ? p : null;
  }
  return null;
}

/**
 * Resolve a local EPUB CFI path (after `!`, e.g. `/4/2/1:12`) to an Element + offset.
 */
function resolveLocalCfi(
  root: Element,
  localPath: string,
): { element: Element; textOffset?: number; clamped: boolean } | null {
  const clean = localPath.replace(/\[[^\]]*\]/g, "");
  const [stepPart, offsetPart] = clean.split(":");
  const steps = (stepPart ?? "")
    .split("/")
    .filter((s) => s.length > 0)
    .map((s) => Number.parseInt(s, 10));
  if (steps.length === 0 || steps.some((n) => !Number.isFinite(n) || n < 0)) {
    return null;
  }

  let current: Element = root;
  const clamped = false;
  for (let i = 0; i < steps.length; i++) {
    const step = steps[i]!;
    if (step % 2 === 0) {
      // Element step (1-based index = step / 2)
      const elemIndex = step / 2 - 1;
      const children = getElementChildren(current);
      if (elemIndex < 0 || elemIndex >= children.length) {
        return null;
      }
      current = children[elemIndex]!;
    } else {
      // Text node step (terminal)
      const textOffset =
        offsetPart != null ? Number.parseInt(offsetPart, 10) : undefined;
      if (textOffset != null && Number.isFinite(textOffset)) {
        const textLen = (current.textContent ?? "").length;
        if (textOffset > textLen) {
          return { element: current, textOffset: textLen, clamped: true };
        }
        return { element: current, textOffset, clamped: false };
      }
      return { element: current, clamped };
    }
  }
  return { element: current, clamped };
}

/**
 * Parse a KOReader XPointer such as:
 *   /body/DocFragment[5]/body/p[3]/text().12
 *   /body/DocFragment[5]/body/div[1]/p[2]/text()[1].8
 */
export function parseKoreaderXPointer(raw: string): {
  docFragmentIndex: number; // 1-based DocFragment[N]
  domPath: Array<{ tag: string; index: number }>;
  textOffset?: number;
} | null {
  const expr = parseXPointerFragment(raw) ?? raw.trim();
  const fragMatch = /^\/?body\/DocFragment\[(\d+)\](.*)$/i.exec(expr);
  if (!fragMatch) return null;
  const docFragmentIndex = Number.parseInt(fragMatch[1]!, 10);
  if (!Number.isFinite(docFragmentIndex) || docFragmentIndex < 1) return null;

  let rest = fragMatch[2] ?? "";
  let textOffset: number | undefined;
  const textMatch = /\/text\(\)(?:\[\d+\])?(?:\.(\d+))?$/i.exec(rest);
  if (textMatch) {
    if (textMatch[1] != null) {
      textOffset = Number.parseInt(textMatch[1], 10);
    }
    rest = rest.slice(0, textMatch.index);
  }

  const segments = rest.split("/").filter((s) => s.length > 0);
  const domPath: Array<{ tag: string; index: number }> = [];
  for (const seg of segments) {
    const m = /^([a-zA-Z0-9_:-]+)(?:\[(\d+)\])?$/.exec(seg);
    if (!m) return null;
    domPath.push({
      tag: m[1]!.toLowerCase(),
      index: m[2] != null ? Number.parseInt(m[2], 10) : 1,
    });
  }
  return { docFragmentIndex, domPath, textOffset };
}

function resolveDomPath(
  root: Element,
  domPath: Array<{ tag: string; index: number }>,
): Element | null {
  let current: Element = root;
  let startIdx = 0;
  const firstTag = domPath[0]?.tag;
  const rootTag = (root.localName ?? root.nodeName ?? "").toLowerCase();
  if (firstTag && firstTag === rootTag) {
    startIdx = 1;
  } else if (firstTag === "body") {
    // Handle KOReader paths starting at /body even when root is <html>
    const body = getElementChildren(root).find(
      (c) => (c.localName ?? c.nodeName ?? "").toLowerCase() === "body",
    );
    if (body) {
      current = body;
      startIdx = 1;
    }
  }

  for (let i = startIdx; i < domPath.length; i++) {
    const seg = domPath[i]!;
    const matching = getElementChildren(current).filter(
      (c) => (c.localName ?? c.nodeName ?? "").toLowerCase() === seg.tag,
    );
    if (seg.index < 1 || seg.index > matching.length) {
      return null;
    }
    current = matching[seg.index - 1]!;
  }
  return current;
}

function computeCharOffsetAndNode(
  body: Element,
  targetElement: Element,
  localTextOffset: number,
): {
  charOffset: number;
  contextText: { before?: string; highlight?: string; after?: string };
} {
  let total = 0;
  let foundOffset: number | null = null;
  let fullText = "";

  const walk = (node: Node) => {
    if (node === targetElement && foundOffset == null) {
      foundOffset = total + Math.max(0, localTextOffset);
    }
    if (isTextNode(node)) {
      const text = node.textContent ?? "";
      total += text.length;
      fullText += text;
      return;
    }
    const children = node.childNodes;
    if (!children) return;
    for (let i = 0; i < children.length; i++) {
      const child = children.item(i);
      if (child) walk(child);
    }
  };
  walk(body);

  const offset = foundOffset ?? 0;
  const targetText = normalizeWhitespace(targetElement.textContent ?? "");
  const sliceHighlight = targetText.slice(0, 48) || undefined;
  const before =
    fullText.slice(Math.max(0, offset - 32), offset).trim() || undefined;
  const after =
    fullText.slice(offset, Math.min(fullText.length, offset + 32)).trim() ||
    undefined;

  return {
    charOffset: offset,
    contextText: {
      ...(before ? { before } : {}),
      ...(sliceHighlight ? { highlight: sliceHighlight } : {}),
      ...(after ? { after } : {}),
    },
  };
}

function findElementAtCharOffset(
  body: Element,
  targetOffset: number,
): { element: Element; textOffset: number } | null {
  let total = 0;
  let lastElement: Element = body;
  const walk = (
    node: Node,
  ): { element: Element; textOffset: number } | null => {
    if (isElementNode(node)) lastElement = node;
    if (isTextNode(node)) {
      const len = (node.textContent ?? "").length;
      if (total + len >= targetOffset) {
        const parent =
          node.parentNode && isElementNode(node.parentNode)
            ? node.parentNode
            : lastElement;
        return {
          element: parent,
          textOffset: Math.max(0, targetOffset - total),
        };
      }
      total += len;
      return null;
    }
    const children = node.childNodes;
    if (!children) return null;
    for (let i = 0; i < children.length; i++) {
      const child = children.item(i);
      if (!child) continue;
      const found = walk(child);
      if (found) return found;
    }
    return null;
  };
  return walk(body);
}

function findUniqueTextMatch(
  body: Element,
  query: { before?: string; highlight: string; after?: string },
): { element: Element; textOffset: number; charOffset: number } | null {
  const fullText = body.textContent ?? "";
  const needle = query.highlight;
  if (!needle) return null;

  const matches: number[] = [];
  let searchFrom = 0;
  while (searchFrom <= fullText.length - needle.length) {
    const idx = fullText.indexOf(needle, searchFrom);
    if (idx < 0) break;
    let ok = true;
    if (query.before) {
      const pre = fullText.slice(
        Math.max(0, idx - query.before.length - 8),
        idx,
      );
      if (!pre.includes(query.before.trim())) ok = false;
    }
    if (ok && query.after) {
      const post = fullText.slice(
        idx + needle.length,
        Math.min(fullText.length, idx + needle.length + query.after.length + 8),
      );
      if (!post.includes(query.after.trim())) ok = false;
    }
    if (ok) matches.push(idx);
    searchFrom = idx + 1;
    if (matches.length > 1) return null; // Ambiguous — never guess first match
  }

  if (matches.length !== 1) return null;
  const charOffset = matches[0]!;
  const resolved = findElementAtCharOffset(body, charOffset);
  if (!resolved) return null;
  return { ...resolved, charOffset };
}

/**
 * Compute Readium standard 1024-byte compressed-block position index for an EPUB.
 */
export async function buildEpubPositionIndex(
  epubBytes: Uint8Array,
): Promise<EpubPositionIndex> {
  using reader = await Epub.using(MemoryAdapter).from(epubBytes, {
    readonly: true,
    cache: false,
  });
  const spineItems = await reader.getSpineItems();
  const pageBreakSource = await reader.getPageBreakSource();
  const spine: EpubSpineSummaryItem[] = [];
  let totalPositions = 0;

  for (let i = 0; i < spineItems.length; i++) {
    const item = spineItems[i]!;
    const archiveLength = await reader.getItemArchiveLength(item.id);
    const positionCount = Math.max(1, Math.ceil(archiveLength / 1024));
    spine.push({
      spineIndex: i,
      id: item.id,
      href: item.href,
      archiveLength,
      startPosition: totalPositions + 1,
      positionCount,
      mediaOverlayId: item.mediaOverlay,
    });
    totalPositions += positionCount;
  }

  return {
    spine,
    totalPositions,
    pageBreakSource: pageBreakSource?.value ?? null,
  };
}

/**
 * Convert a KOReader XPointer string into a canonical Readium `CanonicalLocator`
 * using the actual EPUB archive DOM via `@storyteller/epub`.
 */
export async function koreaderXPointerToCanonical(
  epubBytes: Uint8Array,
  rawXPointer: string,
  options?: { contentRevision?: string; percentage?: number },
): Promise<LocatorConversionResult> {
  const parsed = parseKoreaderXPointer(rawXPointer);
  if (!parsed) {
    return {
      locator: null,
      mappingQuality: "unavailable",
      strategy: "koreader_xpointer_parse_failed",
      reason: "Invalid KOReader XPointer syntax",
    };
  }

  using reader = await Epub.using(MemoryAdapter).from(epubBytes, {
    readonly: true,
    cache: false,
  });
  const spineItems = await reader.getSpineItems();
  const spineIdx = parsed.docFragmentIndex - 1;
  if (spineIdx < 0 || spineIdx >= spineItems.length) {
    return {
      locator: null,
      mappingQuality: "unavailable",
      strategy: "koreader_spine_out_of_bounds",
      reason: `DocFragment[${parsed.docFragmentIndex}] exceeds spine length ${spineItems.length}`,
    };
  }

  const item = spineItems[spineIdx]!;
  const rawXhtml = await reader.readItemContents(item.id);
  const fingerprint = hashBytes(rawXhtml);
  const doc = await reader.readXhtmlItemContents(item.id);
  const root = getDocumentRoot(doc);
  const body = findBodyElement(doc);
  if (!root || !body) {
    return {
      locator: null,
      mappingQuality: "unavailable",
      strategy: "epub_xhtml_missing_root",
    };
  }

  const target = resolveDomPath(root, parsed.domPath);
  if (!target) {
    return {
      locator: null,
      mappingQuality: "unavailable",
      strategy: "koreader_dom_path_not_found",
      reason: "XPointer DOM path did not match target XHTML document",
    };
  }

  const textLen = (target.textContent ?? "").length;
  const clamped = parsed.textOffset != null && parsed.textOffset > textLen;
  const safeOffset =
    parsed.textOffset != null
      ? Math.min(parsed.textOffset, textLen)
      : undefined;

  const spineStep = (spineIdx + 1) * 2;
  const localCfi = buildLocalCfiFromNode(root, target, safeOffset);
  const fullCfi = localCfi ? `epubcfi(/6/${spineStep}!${localCfi})` : undefined;
  const cssSelector = buildCssSelector(root, target);
  const anchorId = findNearestAncestorId(root, target);
  const { charOffset, contextText } = computeCharOffsetAndNode(
    body,
    target,
    safeOffset ?? 0,
  );
  const totalTextLen = (body.textContent ?? "").length;
  const progression =
    totalTextLen > 0 ? Math.max(0, Math.min(1, charOffset / totalTextLen)) : 0;

  const fragments: string[] = [];
  const xptrFrag = buildXPointerFragment(rawXPointer);
  if (xptrFrag) fragments.push(xptrFrag);
  fragments.push(buildCharRangeFragment(charOffset));
  if (anchorId) {
    const anchor = buildAnchorFragment(anchorId);
    if (anchor) fragments.push(anchor);
  }

  return {
    locator: normalizeCanonicalLocator(
      epubLocator({
        href: item.href,
        cfi: fullCfi,
        fragments,
        progression,
        totalProgression: options?.percentage,
        spineIndex: spineIdx,
        cssSelector,
        contentRevision: options?.contentRevision,
        resourceFingerprint: fingerprint,
        text: contextText.highlight ? contextText : undefined,
      }),
    ),
    mappingQuality: clamped ? "verified" : "exact",
    strategy: "epub_dom_xpointer_to_cfi",
  };
}

/**
 * Convert a canonical Readium `CanonicalLocator` into a KOReader XPointer string
 * for the same EPUB representation.
 */
export async function canonicalToKoreaderXPointer(
  epubBytes: Uint8Array,
  locator: CanonicalLocator,
): Promise<{
  xpointer: string | null;
  mappingQuality: MappingQuality;
  strategy: string;
}> {
  // Fast path: preserve existing exact xpointer fragment if present
  for (const frag of locator.locations.fragments ?? []) {
    const existing = parseXPointerFragment(frag);
    if (existing && parseKoreaderXPointer(existing)) {
      return {
        xpointer: existing,
        mappingQuality: "exact",
        strategy: "preserved_xpointer_fragment",
      };
    }
  }

  using reader = await Epub.using(MemoryAdapter).from(epubBytes, {
    readonly: true,
    cache: false,
  });
  const spineItems = await reader.getSpineItems();
  const spineIdx =
    locator.locations.otherLocations?.spineIndex ??
    spineItems.findIndex((s) => s.href === locator.href);
  if (spineIdx < 0 || spineIdx >= spineItems.length) {
    return {
      xpointer: null,
      mappingQuality: "unavailable",
      strategy: "spine_item_not_found",
    };
  }

  const item = spineItems[spineIdx]!;
  const doc = await reader.readXhtmlItemContents(item.id);
  const root = getDocumentRoot(doc);
  const body = findBodyElement(doc);
  if (!root || !body) {
    return {
      xpointer: null,
      mappingQuality: "unavailable",
      strategy: "epub_xhtml_missing_root",
    };
  }

  let resolved: {
    element: Element;
    textOffset?: number;
    clamped?: boolean;
  } | null = null;

  // 1. Try EPUB CFI
  const cfi = extractEpubCfi(locator);
  if (cfi) {
    const bangIdx = cfi.indexOf("!");
    const localPath = (bangIdx >= 0 ? cfi.slice(bangIdx + 1) : cfi).replace(
      /\)$/,
      "",
    );
    resolved = resolveLocalCfi(root, localPath);
  }

  // 2. Fallback: char= offset
  if (!resolved) {
    const charOffset = extractCharOffset(locator);
    if (charOffset != null) {
      resolved = findElementAtCharOffset(body, charOffset);
    }
  }

  // 3. Fallback: unique :~:text= / LocatorText match
  if (!resolved && locator.text?.highlight) {
    const match = findUniqueTextMatch(body, {
      before: locator.text.before,
      highlight: locator.text.highlight,
      after: locator.text.after,
    });
    if (match) {
      resolved = { element: match.element, textOffset: match.textOffset };
    }
  }

  if (!resolved) {
    return {
      xpointer: null,
      mappingQuality: "unavailable",
      strategy: "cfi_to_xpointer_unresolved",
    };
  }

  const localXptr = buildXPointerFromNode(
    root,
    resolved.element,
    resolved.textOffset,
  );
  if (!localXptr) {
    return {
      xpointer: null,
      mappingQuality: "unavailable",
      strategy: "xpointer_serialization_failed",
    };
  }

  // Strip leading root tag (`html`) and prefix `/body/DocFragment[N]`
  const withoutRoot = localXptr.replace(/^\/[a-zA-Z0-9_:-]+/, "");
  const fullXptr = `/body/DocFragment[${spineIdx + 1}]${withoutRoot}`;

  return {
    xpointer: fullXptr,
    mappingQuality: resolved.clamped ? "verified" : "exact",
    strategy: "epub_dom_cfi_to_xpointer",
  };
}

/**
 * Convert a `CanonicalLocator` from one EPUB representation to another.
 * - Step 1: Identical spine resource SHA-256 fingerprint -> `exact`.
 * - Step 2: Unique normalized `LocatorText` / `:~:text=` match -> `verified`.
 * - Otherwise returns `unavailable` (never guesses ambiguous quotes).
 */
export async function convertEpubToEpubLocator(
  targetEpubBytes: Uint8Array,
  sourceLocator: CanonicalLocator,
  options?: { targetContentRevision?: string },
): Promise<LocatorConversionResult> {
  using target = await Epub.using(MemoryAdapter).from(targetEpubBytes, {
    readonly: true,
    cache: false,
  });
  const spineItems = await target.getSpineItems();

  const sourceFingerprint =
    sourceLocator.locations.otherLocations?.resourceFingerprint;
  if (sourceFingerprint) {
    for (let i = 0; i < spineItems.length; i++) {
      const item = spineItems[i]!;
      const bytes = await target.readItemContents(item.id);
      if (hashBytes(bytes) === sourceFingerprint) {
        return {
          locator: normalizeCanonicalLocator({
            ...sourceLocator,
            href: item.href,
            locations: {
              ...sourceLocator.locations,
              otherLocations: {
                ...(sourceLocator.locations.otherLocations ?? {}),
                spineIndex: i,
                ...(options?.targetContentRevision
                  ? { contentRevision: options.targetContentRevision }
                  : {}),
                resourceFingerprint: sourceFingerprint,
              },
            },
          }),
          mappingQuality: "exact",
          strategy: "epub_resource_fingerprint_match",
        };
      }
    }
  }

  // Step 2: Unique text anchor match (`LocatorText` or `:~:text=` directive)
  let query: { before?: string; highlight: string; after?: string } | null =
    sourceLocator.text?.highlight
      ? {
          before: sourceLocator.text.before,
          highlight: sourceLocator.text.highlight,
          after: sourceLocator.text.after,
        }
      : null;
  if (!query) {
    for (const frag of sourceLocator.locations.fragments ?? []) {
      const directive = parseTextDirectiveFragment(frag);
      if (directive) {
        query = directive;
        break;
      }
    }
  }

  if (query?.highlight) {
    const candidates: Array<{
      item: ManifestItem;
      spineIndex: number;
      fingerprint: string;
      root: Element;
      element: Element;
      textOffset: number;
      charOffset: number;
    }> = [];

    for (let i = 0; i < spineItems.length; i++) {
      const item = spineItems[i]!;
      const doc = await target.readXhtmlItemContents(item.id);
      const root = getDocumentRoot(doc);
      const body = findBodyElement(doc);
      if (!root || !body) continue;
      const match = findUniqueTextMatch(body, query);
      if (match) {
        const bytes = await target.readItemContents(item.id);
        candidates.push({
          item,
          spineIndex: i,
          fingerprint: hashBytes(bytes),
          root,
          element: match.element,
          textOffset: match.textOffset,
          charOffset: match.charOffset,
        });
      }
    }

    if (candidates.length === 1) {
      const hit = candidates[0]!;
      const localCfi = buildLocalCfiFromNode(
        hit.root,
        hit.element,
        hit.textOffset,
      );
      const fullCfi = localCfi
        ? `epubcfi(/6/${(hit.spineIndex + 1) * 2}!${localCfi})`
        : undefined;
      const textFrag = buildTextDirectiveFragment(query);
      const fragments = [
        buildCharRangeFragment(hit.charOffset),
        ...(textFrag ? [textFrag] : []),
      ];
      return {
        locator: normalizeCanonicalLocator(
          epubLocator({
            href: hit.item.href,
            cfi: fullCfi,
            fragments,
            spineIndex: hit.spineIndex,
            cssSelector: buildCssSelector(hit.root, hit.element),
            contentRevision: options?.targetContentRevision,
            resourceFingerprint: hit.fingerprint,
            text: query,
          }),
        ),
        mappingQuality: "verified",
        strategy: "epub_unique_text_anchor_match",
      };
    }
    if (candidates.length > 1) {
      return {
        locator: null,
        mappingQuality: "unavailable",
        strategy: "epub_text_anchor_ambiguous",
        reason: `Quote matched ${candidates.length} spine resources`,
      };
    }
  }

  return {
    locator: null,
    mappingQuality: "unavailable",
    strategy: "epub_no_verified_equivalence",
    reason: "Neither resource fingerprint nor unique text anchor matched",
  };
}

/**
 * Convert an EPUB SMIL Media Overlay `<par>` entry between XHTML element ID/href
 * and audio temporal locator `t=...`.
 */
export async function convertEpubMediaOverlayLocator(
  epubBytes: Uint8Array,
  sourceLocator: CanonicalLocator,
  direction: "text_to_audio" | "audio_to_text",
): Promise<LocatorConversionResult> {
  using reader = await Epub.using(MemoryAdapter).from(epubBytes, {
    readonly: true,
    cache: false,
  });
  const manifest = await reader.getManifest();
  const spineItems = await reader.getSpineItems();

  for (const item of spineItems) {
    if (!item.mediaOverlay) continue;
    const smilItem = manifest[item.mediaOverlay];
    if (!smilItem) continue;
    const smilDoc = await reader.readXhtmlItemContents(smilItem.id);
    const root = getDocumentRoot(smilDoc);
    if (!root) continue;

    const pars: Element[] = [];
    const queue: Element[] = [root];
    while (queue.length > 0) {
      const el = queue.shift()!;
      const tag = (el.localName ?? el.nodeName ?? "").toLowerCase();
      if (tag === "par") pars.push(el);
      queue.push(...getElementChildren(el));
    }

    for (const par of pars) {
      const children = getElementChildren(par);
      const textEl = children.find(
        (c) => (c.localName ?? c.nodeName ?? "").toLowerCase() === "text",
      );
      const audioEl = children.find(
        (c) => (c.localName ?? c.nodeName ?? "").toLowerCase() === "audio",
      );
      if (!textEl || !audioEl) continue;

      const textSrc = textEl.getAttribute("src") ?? "";
      const [textHref, textFrag] = textSrc.split("#");
      const audioSrc = audioEl.getAttribute("src") ?? "";
      const clipBegin =
        parseSmilClockToSeconds(audioEl.getAttribute("clipBegin")) ?? 0;
      const clipEnd = parseSmilClockToSeconds(audioEl.getAttribute("clipEnd"));

      if (direction === "text_to_audio") {
        const matchesHref =
          sourceLocator.href === item.href ||
          sourceLocator.href === textHref ||
          sourceLocator.href.endsWith(`/${textHref}`);
        const matchesFrag =
          !textFrag ||
          (sourceLocator.locations.fragments ?? []).some(
            (f) => f === textFrag || f.endsWith(`#${textFrag}`),
          );
        if (matchesHref && matchesFrag) {
          return {
            locator: normalizeCanonicalLocator(
              temporalLocator({
                href: audioSrc,
                mediaType: "audio/mp4",
                positionSeconds: clipBegin,
                durationSeconds: clipEnd != null ? clipEnd : undefined,
              }),
            ),
            mappingQuality: "verified",
            strategy: "epub_smil_media_overlay_text_to_audio",
          };
        }
      } else {
        const temporal = sourceLocator.locations.fragments
          ?.map((f) => parseMediaTemporalFromFrag(f))
          .find((v) => v != null);
        if (temporal == null) continue;
        const matchesAudio =
          sourceLocator.href === audioSrc ||
          sourceLocator.href.endsWith(`/${audioSrc}`);
        const inRange =
          temporal >= clipBegin && (clipEnd == null || temporal <= clipEnd);
        if (matchesAudio && inRange) {
          return {
            locator: normalizeCanonicalLocator(
              epubLocator({
                href: textHref || item.href,
                fragments: textFrag ? [textFrag] : undefined,
              }),
            ),
            mappingQuality: "verified",
            strategy: "epub_smil_media_overlay_audio_to_text",
          };
        }
      }
    }
  }

  return {
    locator: null,
    mappingQuality: "unavailable",
    strategy: "epub_media_overlay_not_matched",
    reason: "No matching SMIL Media Overlay <par> interval found",
  };
}

function parseMediaTemporalFromFrag(frag: string): number | null {
  const m = /^#?t=(\d+(?:\.\d+)?)/.exec(frag.trim());
  return m ? Number.parseFloat(m[1]!) : null;
}

/**
 * Convert between an EPUB `page-list` label and a PDF `pageLabel` when the
 * EPUB declares pagination matching the PDF.
 */
export function matchPageListToPdfLabel(
  pageList: Array<{ label: string; href: string }>,
  pdfPages: Array<{ pageIndex: number; pageLabel?: string }>,
  input:
    | { direction: "epub_to_pdf"; epubHref: string }
    | { direction: "pdf_to_epub"; pdfPageIndex: number },
): {
  mappingQuality: MappingQuality;
  strategy: string;
  matchedLabel?: string;
  pdfPageIndex?: number;
  epubHref?: string;
} {
  if (input.direction === "epub_to_pdf") {
    const entry = pageList.find((p) => p.href === input.epubHref);
    if (!entry) {
      return {
        mappingQuality: "unavailable",
        strategy: "epub_page_list_missing_entry",
      };
    }
    const pdfMatch = pdfPages.find((p) => p.pageLabel === entry.label);
    if (!pdfMatch) {
      return {
        mappingQuality: "unavailable",
        strategy: "pdf_page_label_not_found",
      };
    }
    return {
      mappingQuality: "verified",
      strategy: "epub_page_list_to_pdf_label",
      matchedLabel: entry.label,
      pdfPageIndex: pdfMatch.pageIndex,
    };
  }

  const pdfEntry = pdfPages.find((p) => p.pageIndex === input.pdfPageIndex);
  if (!pdfEntry?.pageLabel) {
    return {
      mappingQuality: "unavailable",
      strategy: "pdf_page_label_missing",
    };
  }
  const epubMatch = pageList.find((p) => p.label === pdfEntry.pageLabel);
  if (!epubMatch) {
    return {
      mappingQuality: "unavailable",
      strategy: "epub_page_list_label_not_found",
    };
  }
  return {
    mappingQuality: "verified",
    strategy: "pdf_label_to_epub_page_list",
    matchedLabel: pdfEntry.pageLabel,
    epubHref: epubMatch.href,
  };
}

export { buildMediaTemporalFragment };
