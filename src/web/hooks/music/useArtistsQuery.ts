import { useEffect, useState } from "react";
import { useInfiniteQuery } from "@tanstack/react-query";
import type { ArtistDetail, ArtistPublic } from "@shared/music";
import type { PaginatedResponse } from "@shared/api";
import { useAccountApi } from "../../app/useAccountApi";
import { useAuth } from "../../app/auth-context";
import { accountQueryScope, queryKeys } from "../../query/query-keys";

export interface ArtistQueryFilters {
  q: string;
  sort: "name" | "addedAt";
  order: "asc" | "desc";
  limit?: number;
}

export function useArtistsQuery(filters: ArtistQueryFilters) {
  const { user, loading } = useAuth();
  const accountApi = useAccountApi();
  const scope = user ? accountQueryScope(user) : null;
  const limit = filters.limit ?? 50;
  const query = useInfiniteQuery({
    queryKey: scope
      ? queryKeys.music.artists(scope, { ...filters, limit })
      : ["account", "signed-out", "music", "artists", filters],
    enabled: !loading && !!scope,
    initialPageParam: undefined as string | undefined,
    queryFn: async ({ pageParam, signal }) => {
      const params = new URLSearchParams({
        sort: filters.sort,
        order: filters.order,
        limit: String(limit),
      });
      if (filters.q) params.set("q", filters.q);
      if (pageParam) params.set("cursor", pageParam);
      return accountApi<PaginatedResponse<ArtistPublic>>(
        `/music/artists?${params}`,
        { signal },
      );
    },
    getNextPageParam: (lastPage) => lastPage.page.nextCursor ?? undefined,
  });

  return {
    ...query,
    artists: query.data?.pages.flatMap((page) => page.data) ?? [],
  };
}

export function useArtistDetail(slug: string | undefined) {
  const accountApi = useAccountApi();
  const [artist, setArtist] = useState<ArtistDetail | null>(null);
  const [loading, setLoading] = useState(Boolean(slug));
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!slug) {
      setArtist(null);
      setLoading(false);
      return;
    }
    let active = true;
    setLoading(true);
    setError(null);
    void accountApi<{ data: ArtistDetail }>(
      `/music/artists/${encodeURIComponent(slug)}`,
    )
      .then((res) => {
        if (!active) return;
        setArtist(res.data);
      })
      .catch((err) => {
        if (!active) return;
        setError(err instanceof Error ? err.message : "Failed to load artist");
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [accountApi, slug]);

  return { artist, loading, error };
}
