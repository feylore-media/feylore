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
