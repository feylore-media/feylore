import { useCallback, useMemo } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { MovieDetail } from "@shared/movies";
import { useAccountApi } from "../../app/useAccountApi";
import { useAuth } from "../../app/auth-context";
import { accountQueryScope, queryKeys } from "../../query/query-keys";

export function useMovieDetail(slug: string | undefined) {
  const { user, loading: authLoading } = useAuth();
  const accountApi = useAccountApi();
  const queryClient = useQueryClient();
  const scope = user ? accountQueryScope(user) : null;
  const queryKey = useMemo(
    () =>
      scope && slug
        ? queryKeys.movies.detail(scope, slug)
        : ["account", "signed-out", "movies", "detail", slug],
    [scope, slug],
  );
  const query = useQuery({
    queryKey,
    enabled: !authLoading && !!scope && !!slug,
    queryFn: async ({ signal }) => {
      const response = await accountApi<{ data: MovieDetail }>(
        `/movies/${slug}`,
        { signal },
      );
      return response.data;
    },
  });
  const refetch = query.refetch;
  const reload = useCallback(() => {
    void refetch();
  }, [refetch]);

  const updateUserState = useCallback(
    async (patch: Partial<MovieDetail["userState"]>) => {
      if (!scope || !slug) return;
      await queryClient.cancelQueries({ queryKey, exact: true });
      queryClient.setQueryData<MovieDetail>(queryKey, (current) =>
        current
          ? { ...current, userState: { ...current.userState, ...patch } }
          : current,
      );
      void Promise.all([
        queryClient.invalidateQueries({
          queryKey: queryKeys.movies.listRoot(scope),
        }),
        queryClient.invalidateQueries({
          queryKey: queryKeys.movies.collections(scope),
        }),
      ]);
    },
    [queryKey, queryClient, scope, slug],
  );

  return {
    movie: query.data ?? null,
    loading: authLoading || query.isPending,
    error: query.error instanceof Error ? query.error.message : null,
    reload,
    updateUserState,
  };
}
