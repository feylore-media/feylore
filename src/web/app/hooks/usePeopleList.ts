import { useCallback, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import type { PeoplePaginatedResponse, PeopleListQuery } from "@shared/people";
import { useAuth } from "../auth-context";
import { useAccountApi } from "../useAccountApi";
import { accountQueryScope, queryKeys } from "../../query/query-keys";

export function usePeopleList(endpoint: string, initialQuery: PeopleListQuery) {
  const [query, setQuery] = useState<PeopleListQuery>(initialQuery);
  const { user, loading: authLoading } = useAuth();
  const accountApi = useAccountApi();
  const scope = user ? accountQueryScope(user) : null;
  const filters = {
    page: query.page,
    size: query.size,
    sort: query.sort,
    letter: query.letter ?? null,
    entityType: query.entityType ?? null,
  };
  const peopleQuery = useQuery({
    queryKey: scope
      ? queryKeys.people.collection(scope, endpoint, filters)
      : ["account", "signed-out", "people", endpoint, filters],
    enabled: !authLoading && !!scope,
    refetchOnMount: "always",
    queryFn: async ({ signal }) => {
      const params = new URLSearchParams();
      params.set("page", String(query.page));
      params.set("size", String(query.size));
      params.set("sort", query.sort);
      if (query.letter) params.set("letter", query.letter);
      if (query.entityType) params.set("entityType", query.entityType);
      const result = await accountApi<{ data: PeoplePaginatedResponse }>(
        `${endpoint}?${params.toString()}`,
        { signal },
      );
      return result.data;
    },
  });

  const setPage = useCallback((page: number) => {
    setQuery((current) => ({ ...current, page }));
  }, []);

  const setLetter = useCallback((letter: string | undefined) => {
    setQuery((current) => ({ ...current, letter, page: 1 }));
  }, []);

  const setSort = useCallback((sort: "az" | "za") => {
    setQuery((current) => ({ ...current, sort, page: 1 }));
  }, []);

  return {
    data: peopleQuery.data ?? null,
    loading: authLoading || peopleQuery.isPending || peopleQuery.isFetching,
    error:
      peopleQuery.error instanceof Error ? peopleQuery.error.message : null,
    query,
    setPage,
    setLetter,
    setSort,
  };
}
