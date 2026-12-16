import { useCallback, useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import type { MovieCollectionPublic, MovieListItem } from "@shared/movies";
import { useAccountApi } from "../../app/useAccountApi";
import { useAuth } from "../../app/auth-context";
import { accountQueryScope, queryKeys } from "../../query/query-keys";

export function useMovieCollections() {
  const { user, loading: authLoading } = useAuth();
  const accountApi = useAccountApi();
  const scope = user ? accountQueryScope(user) : null;
  const queryKey = useMemo(
    () =>
      scope
        ? queryKeys.movies.collections(scope)
        : ["account", "signed-out", "movies", "collections"],
    [scope],
  );
  const query = useQuery({
    queryKey,
    enabled: !authLoading && !!scope,
    queryFn: async ({ signal }) => {
      const response = await accountApi<{ data: MovieCollectionPublic[] }>(
        "/movies/collections",
        { signal },
      );
      return response.data;
    },
  });
  const refetch = query.refetch;
  const reload = useCallback(() => void refetch(), [refetch]);

  return {
    collections: query.data ?? [],
    loading: authLoading || query.isPending,
    error: query.error instanceof Error ? query.error.message : null,
    reload,
  };
}

export type MovieCollectionDetail = MovieCollectionPublic & {
  movies: MovieListItem[];
};

export function useMovieCollectionDetail(slug: string | undefined) {
  const { user, loading: authLoading } = useAuth();
  const accountApi = useAccountApi();
  const scope = user ? accountQueryScope(user) : null;
  const queryKey = useMemo(
    () =>
      scope && slug
        ? queryKeys.movies.collection(scope, slug)
        : ["account", "signed-out", "movies", "collections", slug],
    [scope, slug],
  );
  const query = useQuery({
    queryKey,
    enabled: !authLoading && !!scope && !!slug,
    queryFn: async ({ signal }) => {
      const response = await accountApi<{ data: MovieCollectionDetail }>(
        `/movies/collections/${slug}`,
        { signal },
      );
      return response.data;
    },
  });
  const refetch = query.refetch;
  const reload = useCallback(() => void refetch(), [refetch]);

  return {
    collection: query.data ?? null,
    loading: authLoading || query.isPending,
    error: query.error instanceof Error ? query.error.message : null,
    reload,
  };
}
