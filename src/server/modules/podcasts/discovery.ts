import { createHash } from "node:crypto";
import { outboundFetchJson } from "../metadata/outbound-fetch.js";
import type { PodcastDiscoveryResult } from "../../../shared/podcast-domain.js";

const APPLE_SEARCH_URL = "https://itunes.apple.com/search";
const PODCAST_INDEX_API = "https://api.podcastindex.org/api/1.0";
const USER_AGENT = "Feylore/1.0 (https://github.com/feylore/feylore)";

interface ApplePodcastItem {
  collectionName?: string;
  trackName?: string;
  artistName?: string;
  feedUrl?: string;
  artworkUrl600?: string;
  artworkUrl100?: string;
  primaryGenreName?: string;
  genres?: string[];
}

interface AppleSearchResponse {
  resultCount?: number;
  results?: ApplePodcastItem[];
}

interface PodcastIndexFeedItem {
  title?: string;
  author?: string;
  url?: string;
  artwork?: string;
  image?: string;
  description?: string;
  categories?: Record<string, string> | null;
}

interface PodcastIndexSearchResponse {
  feeds?: PodcastIndexFeedItem[];
}

export function buildPodcastIndexAuthHeaders(
  apiKey: string,
  apiSecret: string,
  nowEpochSeconds = Math.floor(Date.now() / 1000),
): Record<string, string> {
  const ts = String(nowEpochSeconds);
  const hash = createHash("sha1")
    .update(apiKey + apiSecret + ts, "utf8")
    .digest("hex");
  return {
    "User-Agent": USER_AGENT,
    "X-Auth-Date": ts,
    "X-Auth-Key": apiKey,
    Authorization: hash,
  };
}

/**
 * Search Apple Podcasts / iTunes public directory (free, zero credentials).
 * Verified public endpoint: GET https://itunes.apple.com/search?media=podcast&entity=podcast&term=...
 */
export async function searchApplePodcasts(
  query: string,
  limit = 20,
): Promise<PodcastDiscoveryResult[]> {
  const params = new URLSearchParams({
    media: "podcast",
    entity: "podcast",
    term: query.trim(),
    limit: String(Math.max(1, Math.min(50, limit))),
  });
  const res = await outboundFetchJson<AppleSearchResponse>(
    `${APPLE_SEARCH_URL}?${params.toString()}`,
    {
      maxBytes: 2 * 1024 * 1024,
      maxRedirects: 2,
      headers: { "User-Agent": USER_AGENT },
    },
  );
  const items = res.results ?? [];
  const results: PodcastDiscoveryResult[] = [];
  for (const item of items) {
    const title = (item.collectionName ?? item.trackName ?? "").trim();
    const feedUrl = item.feedUrl?.trim() || null;
    if (!title || !feedUrl || !/^https?:\/\//i.test(feedUrl)) continue;
    const categories = (item.genres ?? [])
      .filter((g) => g && g.toLowerCase() !== "podcasts")
      .slice(0, 6);
    if (categories.length === 0 && item.primaryGenreName) {
      categories.push(item.primaryGenreName);
    }
    results.push({
      source: "apple",
      title,
      author: item.artistName?.trim() || null,
      feedUrl,
      artworkUrl: item.artworkUrl600 ?? item.artworkUrl100 ?? null,
      categories,
    });
  }
  return results;
}

/**
 * Search Podcast Index directory when instance-level API credentials are
 * configured (strictly instance-level metadata credentials, never personal).
 */
export async function searchPodcastIndex(
  query: string,
  limit = 20,
  credentials?: { apiKey?: string; apiSecret?: string },
): Promise<PodcastDiscoveryResult[]> {
  const apiKey =
    credentials?.apiKey ?? process.env.PODCASTINDEX_API_KEY?.trim();
  const apiSecret =
    credentials?.apiSecret ?? process.env.PODCASTINDEX_API_SECRET?.trim();
  if (!apiKey || !apiSecret) return [];

  const params = new URLSearchParams({
    q: query.trim(),
    max: String(Math.max(1, Math.min(50, limit))),
  });
  const res = await outboundFetchJson<PodcastIndexSearchResponse>(
    `${PODCAST_INDEX_API}/search/byterm?${params.toString()}`,
    {
      maxBytes: 2 * 1024 * 1024,
      maxRedirects: 2,
      headers: buildPodcastIndexAuthHeaders(apiKey, apiSecret),
    },
  );
  const feeds = res.feeds ?? [];
  const results: PodcastDiscoveryResult[] = [];
  for (const f of feeds) {
    const title = f.title?.trim();
    const feedUrl = f.url?.trim() || null;
    if (!title || !feedUrl || !/^https?:\/\//i.test(feedUrl)) continue;
    const categories = f.categories
      ? Object.values(f.categories).filter(Boolean).slice(0, 6)
      : [];
    results.push({
      source: "podcastindex",
      title,
      author: f.author?.trim() || null,
      feedUrl,
      artworkUrl: f.artwork ?? f.image ?? null,
      categories,
      description: f.description?.trim() || null,
    });
  }
  return results;
}

export const PODCAST_DISCOVERY_CATEGORIES = [
  "Technology",
  "Science",
  "History",
  "News",
  "True Crime",
  "Comedy",
  "Fiction",
  "Arts",
  "Business",
  "Society & Culture",
  "Education",
  "Music",
] as const;
