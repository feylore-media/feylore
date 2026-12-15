import type { PodcastEpisodeListItem } from "@shared/podcasts";

export const podcastLimits = [0, 1, 3, 5];
export function latestEpisodes(
  episodes: PodcastEpisodeListItem[],
  limit: number,
) {
  if (!podcastLimits.includes(limit)) return [];
  const timestamp = (ep: PodcastEpisodeListItem) =>
    Date.parse(ep.publishedAt ?? "") || 0;
  return episodes
    .filter((e) => !e.unavailable)
    .sort((a, b) => timestamp(b) - timestamp(a))
    .slice(0, limit);
}

export const podcastOptions = (user: string, id = "") =>
  "feylore.podcasts.auto." + user + "." + id;
export type PodcastOptions = {
  slug: string;
  limit: number;
  background: boolean;
  trim: boolean;
  removePlayed: boolean;
};
export function readPodcastOptions(key: string): PodcastOptions {
  const empty = {
    slug: "",
    limit: 0,
    background: false,
    trim: false,
    removePlayed: false,
  };
  try {
    const raw = JSON.parse(localStorage.getItem(key) ?? "null");
    if (typeof raw === "number")
      return { ...empty, limit: podcastLimits.includes(raw) ? raw : 0 };
    if (
      !raw ||
      !podcastLimits.includes(raw.limit) ||
      typeof raw.slug !== "string"
    )
      return empty;
    return {
      slug: raw.slug,
      limit: raw.limit,
      background: raw.background === true,
      trim: raw.trim === true,
      removePlayed: raw.removePlayed === true,
    };
  } catch {
    return empty;
  }
}
export function shouldRetire(
  options: PodcastOptions,
  state: {
    automatic: boolean;
    active: boolean;
    pending: boolean;
    played: boolean;
    outdated: boolean;
    ready: boolean;
  },
) {
  return (
    options.limit > 0 &&
    state.automatic &&
    !state.active &&
    !state.pending &&
    ((options.removePlayed && state.played) ||
      (options.trim && state.ready && state.outdated))
  );
}

export const eventName = "feylore-podcast-check";
export function requestPodcastSync(key: string) {
  queueMicrotask(() =>
    window.dispatchEvent(new CustomEvent(eventName, { detail: key })),
  );
}

// Only walk older pages when a managed copy still needs to be identified.
export async function managedEpisodes(
  first: {
    data: PodcastEpisodeListItem[];
    page: { nextCursor: string | null };
  },
  tags: string[],
  fetchPage: (cursor: string) => Promise<typeof first>,
) {
  const missing = new Set(tags);
  const found = new Map<string, PodcastEpisodeListItem>();
  const cursors = new Set<string>();
  let result = first;
  for (;;) {
    for (const episode of result.data) {
      const tag = episode.id + "/" + episode.representationId;
      if (missing.delete(tag)) found.set(tag, episode);
    }
    const next = result.page.nextCursor;
    if (!missing.size || !next || cursors.has(next)) return found;
    cursors.add(next);
    result = await fetchPage(next);
  }
}
