import { assertSafeXmlInput } from "./feed-parser.js";

export interface OpmlFeedEntry {
  title: string;
  feedUrl: string;
  websiteUrl?: string;
  category?: string;
}

export interface OpmlExportShow {
  title: string;
  feedUrl: string;
  websiteUrl?: string | null;
  category?: string | null;
  isPrivate: boolean;
}

function unescapeXml(value: string): string {
  return value
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&");
}

function escapeXml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function parseAttributes(tagAttrs: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  const attrRe = /([A-Za-z0-9_:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
  let m: RegExpExecArray | null;
  while ((m = attrRe.exec(tagAttrs)) !== null) {
    const key = m[1]!.toLowerCase();
    const val = unescapeXml(m[2] ?? m[3] ?? "").trim();
    attrs[key] = val;
  }
  return attrs;
}

/**
 * Safe in-memory OPML 1.0/2.0 parser. Rejects DOCTYPE/ENTITY declarations,
 * bounds input size, never accesses local filesystem paths, and deduplicates
 * feed URLs.
 */
export function parseOpmlFeeds(xml: string): OpmlFeedEntry[] {
  assertSafeXmlInput(xml);
  const entries: OpmlFeedEntry[] = [];
  const seenUrls = new Set<string>();
  const categoryStack: string[] = [];

  const tokenRe = /<(\/?)outline\b([^>]*?)(\/?)>/gi;
  let m: RegExpExecArray | null;
  while ((m = tokenRe.exec(xml)) !== null) {
    const isClosing = m[1] === "/";
    const rawAttrs = m[2] ?? "";
    const isSelfClosing = m[3] === "/";

    if (isClosing) {
      categoryStack.pop();
      continue;
    }

    const attrs = parseAttributes(rawAttrs);
    const xmlUrl = attrs.xmlurl;
    const title = attrs.title || attrs.text || "";

    if (xmlUrl && /^https?:\/\//i.test(xmlUrl)) {
      const normalized = xmlUrl.trim();
      if (!seenUrls.has(normalized)) {
        seenUrls.add(normalized);
        entries.push({
          title: title || normalized,
          feedUrl: normalized,
          ...(attrs.htmlurl && /^https?:\/\//i.test(attrs.htmlurl)
            ? { websiteUrl: attrs.htmlurl }
            : {}),
          ...(categoryStack.length > 0
            ? { category: categoryStack[categoryStack.length - 1] }
            : {}),
        });
      }
      if (!isSelfClosing) {
        categoryStack.push(title);
      }
    } else if (!isSelfClosing && title) {
      categoryStack.push(title);
    }
  }

  return entries;
}

/**
 * Generate OPML 2.0 XML for a user's subscriptions. Private feeds are excluded
 * by default unless `includePrivate` is explicitly true.
 */
export function exportOpmlFeeds(
  shows: OpmlExportShow[],
  options: { includePrivate?: boolean; ownerTitle?: string } = {},
): { xml: string; exportedCount: number; excludedPrivateCount: number } {
  const includePrivate = Boolean(options.includePrivate);
  let excludedPrivateCount = 0;
  const included: OpmlExportShow[] = [];

  for (const show of shows) {
    if (show.isPrivate && !includePrivate) {
      excludedPrivateCount++;
      continue;
    }
    included.push(show);
  }

  const lines: string[] = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<opml version="2.0">',
    "  <head>",
    `    <title>${escapeXml(options.ownerTitle ?? "Feylore Podcast Subscriptions")}</title>`,
    `    <dateCreated>${new Date().toUTCString()}</dateCreated>`,
    "  </head>",
    "  <body>",
  ];

  for (const s of included) {
    const attrs = [
      'type="rss"',
      `text="${escapeXml(s.title)}"`,
      `title="${escapeXml(s.title)}"`,
      `xmlUrl="${escapeXml(s.feedUrl)}"`,
      ...(s.websiteUrl ? [`htmlUrl="${escapeXml(s.websiteUrl)}"`] : []),
      ...(s.category ? [`category="${escapeXml(s.category)}"`] : []),
    ];
    lines.push(`    <outline ${attrs.join(" ")} />`);
  }

  lines.push("  </body>", "</opml>", "");
  return {
    xml: lines.join("\n"),
    exportedCount: included.length,
    excludedPrivateCount,
  };
}
