import { useCallback, useMemo } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { TvSeasonDetail, TvShowDetail } from "@shared/tv";
import { useAccountApi } from "../../app/useAccountApi";
import { useAuth } from "../../app/auth-context";
import { accountQueryScope, queryKeys } from "../../query/query-keys";

export function useTvShowDetail(slug: string | undefined) {
  const { user, loading: authLoading } = useAuth();
  const accountApi = useAccountApi();
  const queryClient = useQueryClient();
  const scope = user ? accountQueryScope(user) : null;
  const queryKey = useMemo(
    () =>
      scope && slug
        ? queryKeys.tv.show(scope, slug)
        : ["account", "signed-out", "tv", "show", slug],
    [scope, slug],
  );
  const query = useQuery({
    queryKey,
    enabled: !authLoading && !!scope && !!slug,
    queryFn: async ({ signal }) => {
      const response = await accountApi<{ data: TvShowDetail }>(
        `/tv/shows/${slug}`,
        { signal },
      );
      return response.data;
    },
  });
  const refetch = query.refetch;
  const reload = useCallback(() => void refetch(), [refetch]);

  const updateUserState = useCallback(
    (patch: Partial<TvShowDetail["userState"]>) => {
      if (!scope || !slug) return;
      queryClient.setQueryData<TvShowDetail>(queryKey, (current) =>
        current
          ? { ...current, userState: { ...current.userState, ...patch } }
          : current,
      );
      void queryClient.invalidateQueries({
        queryKey: queryKeys.tv.listRoot(scope),
      });
    },
    [queryKey, queryClient, scope, slug],
  );

  return {
    show: query.data ?? null,
    loading: authLoading || query.isPending,
    error: query.error instanceof Error ? query.error.message : null,
    reload,
    updateUserState,
  };
}

export function useTvSeasonDetail(
  slug: string | undefined,
  seasonNumber: string | undefined,
) {
  const { user, loading: authLoading } = useAuth();
  const accountApi = useAccountApi();
  const scope = user ? accountQueryScope(user) : null;
  const queryKey = useMemo(
    () =>
      scope && slug && seasonNumber
        ? queryKeys.tv.season(scope, slug, seasonNumber)
        : ["account", "signed-out", "tv", "season", slug, seasonNumber],
    [scope, slug, seasonNumber],
  );
  const query = useQuery({
    queryKey,
    enabled: !authLoading && !!scope && !!slug && !!seasonNumber,
    queryFn: async ({ signal }) => {
      const response = await accountApi<{ data: TvSeasonDetail }>(
        `/tv/shows/${slug}/s/${seasonNumber}`,
        { signal },
      );
      return response.data;
    },
  });
  const refetch = query.refetch;
  const reload = useCallback(() => void refetch(), [refetch]);

  return {
    season: query.data ?? null,
    loading: authLoading || query.isPending,
    error: query.error instanceof Error ? query.error.message : null,
    reload,
  };
}
