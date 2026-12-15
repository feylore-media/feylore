import { useCallback, useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import type { TvEpisodeDetail } from "@shared/tv";
import { useAccountApi } from "../../app/useAccountApi";
import { useAuth } from "../../app/auth-context";
import { accountQueryScope, queryKeys } from "../../query/query-keys";

export function useTvEpisode(
  slug: string | undefined,
  seasonNumber: string | undefined,
  episodeNumber: string | undefined,
) {
  const { user, loading: authLoading } = useAuth();
  const accountApi = useAccountApi();
  const scope = user ? accountQueryScope(user) : null;
  const queryKey = useMemo(
    () =>
      scope && slug && seasonNumber && episodeNumber
        ? queryKeys.tv.episode(scope, slug, seasonNumber, episodeNumber)
        : [
            "account",
            "signed-out",
            "tv",
            "episode",
            slug,
            seasonNumber,
            episodeNumber,
          ],
    [scope, slug, seasonNumber, episodeNumber],
  );
  const query = useQuery({
    queryKey,
    enabled:
      !authLoading && !!scope && !!slug && !!seasonNumber && !!episodeNumber,
    queryFn: async ({ signal }) => {
      const response = await accountApi<{ data: TvEpisodeDetail }>(
        `/tv/shows/${slug}/s/${seasonNumber}/e/${episodeNumber}`,
        { signal },
      );
      return response.data;
    },
  });
  const refetch = query.refetch;
  const reload = useCallback(() => void refetch(), [refetch]);

  return {
    episode: query.data ?? null,
    loading: authLoading || query.isPending,
    error: query.error instanceof Error ? query.error.message : null,
    reload,
  };
}
