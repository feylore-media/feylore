import Parser from "rss-parser";
import { parseHTML } from "linkedom";
import { createHash } from "node:crypto";
import { outboundFetch } from "../metadata/outbound-fetch.js";
import { ValidationError } from "../../../shared/errors.js";
import { plainTextFromHtml } from "../../../shared/plain-text.js";

export const MAX_FEED_BYTES = 8 * 1024 * 1024;
export function assertSafeXmlInput(xml: string) {
  if (Buffer.byteLength(xml) > MAX_FEED_BYTES)
    throw new Error("Feed XML exceeds maximum allowed size");
  if (/<!\s*(DOCTYPE|ENTITY)\b/i.test(xml))
    throw new Error("Unsafe XML DOCTYPE/ENTITY declarations are not allowed");
}

function secureUrl(raw: string, base?: string) {
  let url: URL;
  try {
    url = new URL(raw, base);
  } catch {
    throw new ValidationError("Invalid source URL");
  }
  if (
    url.protocol !== "https:" ||
    url.username ||
    url.password ||
    url.href.length > 2048
  )
    throw new ValidationError("A secure feed address is required");
  return url;
}

export function sourceUrl(raw: string, base?: string) {
  const url = secureUrl(raw, base);
  url.hash = "";
  return url.href;
}

export async function discoverFeed(
  raw: string,
  headers: Record<string, string> = {},
) {
  const url = sourceUrl(raw);
  const options = {
    maxBytes: MAX_FEED_BYTES,
    maxRedirects: 5,
    timeoutMs: 15000,
    headers,
  };
  const response = await outboundFetch(url, options);
  const base = response.finalUrl ?? url;
  if (
    response.status === 200 &&
    (/text\/html/i.test(response.headers.get("content-type") ?? "") ||
      /^\s*(?:<!doctype html|<html)/i.test(response.body))
  ) {
    if (headers.Authorization || Buffer.byteLength(response.body) > 1024 * 1024)
      throw new ValidationError("Provide a direct feed URL");
    const { document } = parseHTML(response.body) as unknown as {
      document: {
        querySelectorAll(
          selector: string,
        ): Array<{ getAttribute(name: string): string | null }>;
      };
    };
    const links = document.querySelectorAll("head link[href]");
    for (const link of links) {
      if (
        !link
          .getAttribute("rel")
          ?.toLowerCase()
          .split(/\s+/)
          .includes("alternate") ||
        !/^application\/(rss|atom)\+xml(?:;|$)/i.test(
          link.getAttribute("type") ?? "",
        )
      )
        continue;
      const target = sourceUrl(link.getAttribute("href")!, base);
      const feed = await outboundFetch(target, options);
      return { ...feed, feedUrl: target };
    }
    throw new ValidationError("No RSS or Atom link found");
  }
  return { ...response, feedUrl: url };
}

const parser = new Parser({ customFields: { item: ["published", "id"] } });
export async function parseReleases(xml: string, base: string) {
  assertSafeXmlInput(xml);
  const feed = await parser.parseString(xml);
  const title = (plainTextFromHtml(String(feed.title ?? "")) ?? "")
    .trim()
    .slice(0, 500);
  if (!title || feed.items.length > 2000)
    throw new ValidationError("Invalid publication feed");
  const releases = new Map<
    string,
    {
      title: string;
      destination: string;
      publishedAt: Date | null;
      releaseKey: string;
    }
  >();
  for (const item of feed.items) {
    const entry = item as typeof item & { published?: string; id?: string };
    const link =
      item.link || (item.guid?.startsWith("https://") ? item.guid : undefined);
    if (!link || !item.title) continue;
    let destination;
    try {
      destination = secureUrl(link, base).href;
    } catch {
      continue;
    }
    const releaseKey = createHash("sha256")
      .update(String(item.guid || entry.id || "").trim() || destination)
      .digest("hex");
    const date = entry.id ? entry.published : item.pubDate;
    const publishedAt =
      date && Number.isFinite(Date.parse(date)) ? new Date(date) : null;
    const name = (plainTextFromHtml(String(item.title)) ?? "")
      .trim()
      .slice(0, 500);
    if (name)
      releases.set(releaseKey, {
        releaseKey,
        title: name,
        destination,
        publishedAt,
      });
  }
  return { title, releases: [...releases.values()] };
}
