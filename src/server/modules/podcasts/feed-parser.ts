import Parser from "rss-parser";
import { plainTextFromHtml } from "../../../shared/plain-text.js";
import type {
  PodcastAlternateEnclosure,
  PodcastEpisodeType,
  PodcastFundingLink,
  PodcastLiveStatus,
  PodcastPerson,
  PodcastShowType,
  PodcastSoundbite,
  PodcastTranscriptLink,
} from "../../../shared/podcast-domain.js";

import { assertSafeXmlInput } from "../subscriptions/feed.js";
export {
  assertSafeXmlInput,
  MAX_FEED_BYTES as MAX_FEED_XML_BYTES,
} from "../subscriptions/feed.js";

const parser = new Parser<Record<string, unknown>, Record<string, unknown>>({
  customFields: {
    feed: [
      ["itunes:type", "itunesType"],
      ["itunes:explicit", "itunesExplicit"],
      ["itunes:category", "itunesCategory", { keepArray: true }],
      ["podcast:guid", "podcastGuid"],
      ["podcast:locked", "podcastLocked"],
      ["podcast:funding", "podcastFunding", { keepArray: true }],
      ["podcast:person", "podcastPerson", { keepArray: true }],
      ["podcast:liveItem", "podcastLiveItem", { keepArray: true }],
    ] as never,
    item: [
      ["link", "atomLinks", { keepArray: true }],
      ["itunes:duration", "itunesDuration"],
      ["itunes:episode", "itunesEpisode"],
      ["itunes:season", "itunesSeason"],
      ["itunes:episodeType", "itunesEpisodeType"],
      ["podcast:season", "podcastSeason"],
      ["podcast:episode", "podcastEpisode"],
      ["podcast:chapters", "podcastChapters"],
      ["podcast:transcript", "podcastTranscript", { keepArray: true }],
      ["podcast:person", "podcastPerson", { keepArray: true }],
      [
        "podcast:alternateEnclosure",
        "podcastAlternateEnclosure",
        { keepArray: true },
      ],
      ["podcast:funding", "podcastFunding", { keepArray: true }],
      ["podcast:soundbite", "podcastSoundbite", { keepArray: true }],
    ],
  },
});

export interface ParsedPodcastFeed {
  title: string;
  description?: string;
  author?: string;
  imageUrl?: string;
  link?: string;
  language?: string;
  podcastGuid?: string;
  showType: PodcastShowType;
  explicit: boolean;
  locked: boolean;
  categories: string[];
  funding: PodcastFundingLink[];
  persons: PodcastPerson[];
  extensions?: Record<string, unknown>;
  episodes: ParsedPodcastEpisode[];
}

export interface ParsedPodcastEpisode {
  guid: string;
  title: string;
  description?: string;
  publishedAt?: Date;
  durationSeconds?: number;
  episodeNumber?: number;
  seasonNumber?: number;
  episodeType: PodcastEpisodeType;
  enclosureUrl?: string;
  enclosureMime?: string;
  enclosureBytes?: number;
  imageUrl?: string;
  chaptersUrl?: string;
  transcripts: PodcastTranscriptLink[];
  persons: PodcastPerson[];
  alternateEnclosures: PodcastAlternateEnclosure[];
  funding: PodcastFundingLink[];
  soundbites: PodcastSoundbite[];
  liveStatus: PodcastLiveStatus;
  liveStartAt?: Date;
  liveEndAt?: Date;
  extensions?: Record<string, unknown>;
}

function parseDuration(value: unknown): number | undefined {
  if (typeof value === "number" && Number.isFinite(value) && value > 0) {
    return Math.round(value);
  }
  if (typeof value !== "string" || !value.trim()) return undefined;
  const trimmed = value.trim();
  if (/^\d+(\.\d+)?$/.test(trimmed))
    return Math.round(Number.parseFloat(trimmed));
  const parts = trimmed.split(":").map((p) => Number.parseFloat(p));
  if (parts.some((n) => Number.isNaN(n))) return undefined;
  if (parts.length === 3) {
    return Math.round(parts[0]! * 3600 + parts[1]! * 60 + parts[2]!);
  }
  if (parts.length === 2) {
    return Math.round(parts[0]! * 60 + parts[1]!);
  }
  return undefined;
}

function parseBooleanFlag(value: unknown): boolean {
  if (typeof value === "boolean") return value;
  if (typeof value !== "string") return false;
  const norm = value.trim().toLowerCase();
  return (
    norm === "yes" || norm === "true" || norm === "explicit" || norm === "1"
  );
}

function parseIntSafe(value: unknown): number | undefined {
  if (typeof value === "number" && Number.isFinite(value))
    return Math.trunc(value);
  if (typeof value === "object" && value !== null && "_" in value) {
    return parseIntSafe((value as { _?: unknown })._);
  }
  if (typeof value === "string") {
    const n = Number.parseInt(value.trim(), 10);
    return Number.isNaN(n) ? undefined : n;
  }
  return undefined;
}

function textOf(node: unknown): string | undefined {
  if (typeof node === "string") return node.trim() || undefined;
  if (typeof node === "object" && node !== null && "_" in node) {
    const s = (node as { _?: unknown })._;
    return typeof s === "string" ? s.trim() || undefined : undefined;
  }
  return undefined;
}

function attrsOf(node: unknown): Record<string, string> {
  if (typeof node === "object" && node !== null && "$" in node) {
    const raw = (node as { $?: Record<string, unknown> }).$;
    if (raw && typeof raw === "object") {
      const out: Record<string, string> = {};
      for (const [k, v] of Object.entries(raw)) {
        if (typeof v === "string") out[k] = v;
      }
      return out;
    }
  }
  return {};
}

function safeHttpsOrHttpUrl(url: string | undefined): string | undefined {
  if (!url) return undefined;
  const trimmed = url.trim();
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  return undefined;
}

function parsePersons(nodes: unknown[] | undefined): PodcastPerson[] {
  if (!Array.isArray(nodes)) return [];
  const out: PodcastPerson[] = [];
  for (const n of nodes) {
    const name = textOf(n);
    if (!name) continue;
    const attrs = attrsOf(n);
    out.push({
      name,
      ...(attrs.role ? { role: attrs.role.trim() } : {}),
      ...(attrs.group ? { group: attrs.group.trim() } : {}),
      ...(safeHttpsOrHttpUrl(attrs.img)
        ? { img: safeHttpsOrHttpUrl(attrs.img) }
        : {}),
      ...(safeHttpsOrHttpUrl(attrs.href)
        ? { href: safeHttpsOrHttpUrl(attrs.href) }
        : {}),
    });
  }
  return out;
}

function parseFunding(nodes: unknown[] | undefined): PodcastFundingLink[] {
  if (!Array.isArray(nodes)) return [];
  const out: PodcastFundingLink[] = [];
  for (const n of nodes) {
    const attrs = attrsOf(n);
    const url = safeHttpsOrHttpUrl(attrs.url);
    if (!url) continue;
    const label = textOf(n) || "Support this show";
    out.push({ url, label });
  }
  return out;
}

function parseTranscripts(
  nodes: unknown[] | undefined,
): PodcastTranscriptLink[] {
  if (!Array.isArray(nodes)) return [];
  const out: PodcastTranscriptLink[] = [];
  for (const n of nodes) {
    const attrs = attrsOf(n);
    const url = safeHttpsOrHttpUrl(attrs.url);
    const type = attrs.type?.trim().toLowerCase();
    if (!url || !type) continue;
    out.push({
      url,
      type,
      ...(attrs.language ? { language: attrs.language.trim() } : {}),
      ...(attrs.rel ? { rel: attrs.rel.trim() } : {}),
    });
  }
  return out;
}

function parseAlternateEnclosures(
  nodes: unknown[] | undefined,
): PodcastAlternateEnclosure[] {
  if (!Array.isArray(nodes)) return [];
  const out: PodcastAlternateEnclosure[] = [];
  for (const n of nodes) {
    const attrs = attrsOf(n);
    const type = attrs.type?.trim().toLowerCase();
    if (!type) continue;
    const obj = n as Record<string, unknown>;
    const rawSources = obj["podcast:source"];
    const sources = Array.isArray(rawSources)
      ? rawSources
      : rawSources
        ? [rawSources]
        : [];
    for (const s of sources) {
      const sAttrs = attrsOf(s);
      const url = safeHttpsOrHttpUrl(sAttrs.uri ?? sAttrs.url);
      if (!url) continue;
      out.push({
        type,
        url,
        ...(parseIntSafe(attrs.length)
          ? { length: parseIntSafe(attrs.length) }
          : {}),
        ...(parseIntSafe(attrs.bitrate)
          ? { bitrate: parseIntSafe(attrs.bitrate) }
          : {}),
        ...(attrs.title ? { title: attrs.title.trim() } : {}),
        ...(attrs.default === "true" ? { isDefault: true } : {}),
      });
    }
  }
  return out;
}

function parseSoundbites(nodes: unknown[] | undefined): PodcastSoundbite[] {
  if (!Array.isArray(nodes)) return [];
  const out: PodcastSoundbite[] = [];
  for (const n of nodes) {
    const attrs = attrsOf(n);
    const startTime = Number.parseFloat(attrs.startTime ?? "");
    const duration = Number.parseFloat(attrs.duration ?? "");
    if (
      !Number.isFinite(startTime) ||
      !Number.isFinite(duration) ||
      duration <= 0
    ) {
      continue;
    }
    out.push({
      startTime,
      duration,
      ...(textOf(n) ? { title: textOf(n) } : {}),
    });
  }
  return out;
}

function parseCategories(
  rawItunesCategories: unknown[] | undefined,
  fallbackCategories: string[] | undefined,
): string[] {
  const set = new Set<string>();
  const walk = (node: unknown) => {
    const attrs = attrsOf(node);
    if (attrs.text?.trim()) set.add(attrs.text.trim());
    if (typeof node === "string" && node.trim()) set.add(node.trim());
    if (typeof node === "object" && node !== null) {
      const sub = (node as Record<string, unknown>)["itunes:category"];
      if (Array.isArray(sub)) sub.forEach(walk);
      else if (sub) walk(sub);
    }
  };
  if (Array.isArray(rawItunesCategories)) rawItunesCategories.forEach(walk);
  if (Array.isArray(fallbackCategories)) {
    for (const c of fallbackCategories) {
      if (typeof c === "string" && c.trim()) set.add(c.trim());
    }
  }
  return [...set].slice(0, 12);
}

function episodeGuid(item: Parser.Item, index: number): string {
  if (item.guid && String(item.guid).trim()) return String(item.guid).trim();
  const atomId = (item as Record<string, unknown>).id;
  if (typeof atomId === "string" && atomId.trim()) return atomId.trim();
  if (item.link && item.link.trim()) return item.link.trim();
  if (item.enclosure?.url) return item.enclosure.url;
  return `synthetic-${index}-${item.title ?? "untitled"}`;
}

function parseLiveItems(nodes: unknown[] | undefined): ParsedPodcastEpisode[] {
  if (!Array.isArray(nodes)) return [];
  const out: ParsedPodcastEpisode[] = [];
  for (let i = 0; i < nodes.length; i++) {
    const n = nodes[i] as Record<string, unknown>;
    const attrs = attrsOf(n);
    const rawStatus = (attrs.status ?? "").toLowerCase();
    const liveStatus: PodcastLiveStatus =
      rawStatus === "live" || rawStatus === "pending" || rawStatus === "ended"
        ? rawStatus
        : "pending";
    const guid =
      textOf(Array.isArray(n.guid) ? n.guid[0] : n.guid) ??
      `live-${i}-${attrs.start ?? "item"}`;
    const title =
      textOf(Array.isArray(n.title) ? n.title[0] : n.title) ?? "Live Broadcast";
    const desc = textOf(
      Array.isArray(n.description) ? n.description[0] : n.description,
    );
    const rawEnc = Array.isArray(n.enclosure) ? n.enclosure[0] : n.enclosure;
    const encAttrs = attrsOf(rawEnc);
    const rawContentLink = Array.isArray(n["podcast:contentLink"])
      ? n["podcast:contentLink"][0]
      : n["podcast:contentLink"];
    const contentHref = attrsOf(rawContentLink).href;

    const startDate = attrs.start ? new Date(attrs.start) : undefined;
    const endDate = attrs.end ? new Date(attrs.end) : undefined;

    out.push({
      guid,
      title,
      description: desc ? plainTextFromHtml(desc) : undefined,
      publishedAt:
        startDate && !Number.isNaN(startDate.getTime())
          ? startDate
          : new Date(),
      episodeType: "full",
      enclosureUrl: safeHttpsOrHttpUrl(encAttrs.url ?? contentHref),
      enclosureMime: encAttrs.type,
      enclosureBytes: parseIntSafe(encAttrs.length),
      transcripts: [],
      persons: parsePersons(
        Array.isArray(n["podcast:person"]) ? n["podcast:person"] : undefined,
      ),
      alternateEnclosures: [],
      funding: [],
      soundbites: [],
      liveStatus,
      liveStartAt:
        startDate && !Number.isNaN(startDate.getTime()) ? startDate : undefined,
      liveEndAt:
        endDate && !Number.isNaN(endDate.getTime()) ? endDate : undefined,
    });
  }
  return out;
}

export async function parsePodcastFeed(
  xml: string,
): Promise<ParsedPodcastFeed> {
  assertSafeXmlInput(xml);
  const feed = (await parser.parseString(xml)) as Parser.Output<Parser.Item> & {
    language?: string;
    itunesType?: string;
    itunesExplicit?: string;
    itunesCategory?: unknown[];
    podcastGuid?: unknown;
    podcastLocked?: unknown;
    podcastFunding?: unknown[];
    podcastPerson?: unknown[];
    podcastLiveItem?: unknown[];
  };

  const imageUrl =
    typeof feed.itunes?.image === "string"
      ? feed.itunes.image
      : ((feed.itunes?.image as { href?: string } | undefined)?.href ??
        feed.image?.url);

  const rawShowType = (feed.itunesType ?? "").trim().toLowerCase();
  const showType: PodcastShowType =
    rawShowType === "serial" ? "serial" : "episodic";

  const episodes: ParsedPodcastEpisode[] = (feed.items ?? []).map(
    (item, index) => {
      const raw = item as Parser.Item & {
        itunesDuration?: string;
        itunesEpisode?: string;
        itunesSeason?: string;
        itunesEpisodeType?: string;
        podcastSeason?: unknown;
        podcastEpisode?: unknown;
        podcastChapters?: unknown;
        podcastTranscript?: unknown[];
        podcastPerson?: unknown[];
        podcastAlternateEnclosure?: unknown[];
        podcastFunding?: unknown[];
        podcastSoundbite?: unknown[];
        itunes?: {
          image?: string | { href?: string };
          duration?: string;
        };
      };

      const atomLinks = (
        raw as {
          atomLinks?: Array<{
            $?: { rel?: string; href?: string; type?: string; length?: string };
          }>;
        }
      ).atomLinks;
      const audio = atomLinks?.find((link) => link.$?.rel === "enclosure")?.$;
      const enclosure =
        raw.enclosure ??
        (audio?.href
          ? { url: audio.href, type: audio.type, length: audio.length }
          : undefined);
      const itemImage =
        typeof raw.itunes?.image === "string"
          ? raw.itunes.image
          : raw.itunes?.image?.href;

      const rawEpType = (raw.itunesEpisodeType ?? "").trim().toLowerCase();
      const episodeType: PodcastEpisodeType =
        rawEpType === "trailer" || rawEpType === "bonus" ? rawEpType : "full";

      const chaptersAttrs = attrsOf(raw.podcastChapters);
      const chaptersUrl = safeHttpsOrHttpUrl(chaptersAttrs.url);

      const pubDate = raw.pubDate ?? raw.isoDate;
      const parsedDate = pubDate ? new Date(pubDate) : undefined;

      return {
        guid: episodeGuid(raw, index),
        title: raw.title?.trim() || `Episode ${index + 1}`,
        description: plainTextFromHtml(
          raw.contentSnippet ?? raw.content ?? raw.summary,
        ),
        publishedAt:
          parsedDate && !Number.isNaN(parsedDate.getTime())
            ? parsedDate
            : undefined,
        durationSeconds: parseDuration(
          raw.itunesDuration ?? raw.itunes?.duration,
        ),
        episodeNumber:
          parseIntSafe(raw.podcastEpisode) ?? parseIntSafe(raw.itunesEpisode),
        seasonNumber:
          parseIntSafe(raw.podcastSeason) ?? parseIntSafe(raw.itunesSeason),
        episodeType,
        enclosureUrl: enclosure?.url,
        enclosureMime: enclosure?.type,
        enclosureBytes: parseIntSafe(enclosure?.length),
        imageUrl: itemImage,
        chaptersUrl,
        transcripts: parseTranscripts(raw.podcastTranscript),
        persons: parsePersons(raw.podcastPerson),
        alternateEnclosures: parseAlternateEnclosures(
          raw.podcastAlternateEnclosure,
        ),
        funding: parseFunding(raw.podcastFunding),
        soundbites: parseSoundbites(raw.podcastSoundbite),
        liveStatus: "none",
      };
    },
  );

  const liveItems = parseLiveItems(feed.podcastLiveItem);

  return {
    title: feed.title?.trim() || "Untitled Podcast",
    description: plainTextFromHtml(feed.description ?? feed.itunes?.summary),
    author:
      feed.itunes?.author ??
      (typeof (feed as unknown as Record<string, unknown>).creator === "string"
        ? ((feed as unknown as Record<string, unknown>).creator as string)
        : undefined) ??
      (typeof (feed as unknown as Record<string, unknown>).managingEditor ===
      "string"
        ? ((feed as unknown as Record<string, unknown>)
            .managingEditor as string)
        : undefined),
    imageUrl,
    link: safeHttpsOrHttpUrl(feed.link),
    language: feed.language?.trim() || undefined,
    podcastGuid: textOf(feed.podcastGuid),
    showType,
    explicit: parseBooleanFlag(feed.itunesExplicit ?? feed.itunes?.explicit),
    locked: parseBooleanFlag(textOf(feed.podcastLocked)),
    categories: parseCategories(
      feed.itunesCategory,
      feed.itunes?.categories as string[] | undefined,
    ),
    funding: parseFunding(feed.podcastFunding),
    persons: parsePersons(feed.podcastPerson),
    episodes: [...liveItems, ...episodes],
  };
}
