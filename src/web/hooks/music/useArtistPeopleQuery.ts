import { useQuery } from "@tanstack/react-query";
import type { PeoplePaginatedResponse } from "@shared/people";
import { useAccountApi } from "../../app/useAccountApi";
import { useAuth } from "../../app/auth-context";
import { accountQueryScope, queryKeys } from "../../query/query-keys";

const PAGE_SIZE = 42;

export function useArtistPeopleQuery({
  q,
  page,
  order,
  enabled = true,
}: {
  q: string;
  page: number;
  order: "asc" | "desc";
  enabled?: boolean;
}) {
  const { user, loading } = useAuth();
  const accountApi = useAccountApi();
  const scope = user ? accountQueryScope(user) : null;
  const filters = { q, page, order, size: PAGE_SIZE };

  return useQuery({
    queryKey: scope
      ? queryKeys.music.artistPeople(scope, filters)
      : ["account", "signed-out", "music", "artist-people", filters],
    enabled: enabled && !loading && !!scope,
    queryFn: async ({ signal }) => {
      const params = new URLSearchParams({
        page: String(page),
        size: String(PAGE_SIZE),
        sort: order === "asc" ? "az" : "za",
      });
      if (q) params.set("q", q);
      const response = await accountApi<{
        data: PeoplePaginatedResponse;
      }>(`/music/artists/people?${params}`, { signal });
      return response.data;
    },
  });
}
