import { useCallback, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import type {
  PeoplePaginatedResponse,
  PeopleListQuery,
  PeopleSort,
} from "@shared/people";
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
    scope: query.scope ?? "all",
    sort: query.sort,
    letter: query.letter ?? null,
    q: query.q ?? null,
    entityType: query.entityType ?? null,
    media: query.media?.join(",") ?? null,
    roles: query.roles?.join(",") ?? null,
    includeGroups: query.includeGroups?.join(",") ?? null,
    excludeGroups: query.excludeGroups?.join(",") ?? null,
    relationship: query.relationship ?? null,
    activity: query.activity ?? null,
    metadata: query.metadata ?? null,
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
      if (query.scope) params.set("scope", query.scope);
      params.set("sort", query.sort);
      if (query.letter) params.set("letter", query.letter);
      if (query.q) params.set("q", query.q);
      if (query.entityType) params.set("entityType", query.entityType);
      if (query.media?.length) params.set("media", query.media.join(","));
      if (query.roles?.length) params.set("roles", query.roles.join(","));
      if (query.includeGroups?.length)
        params.set("includeGroups", query.includeGroups.join(","));
      if (query.excludeGroups?.length)
        params.set("excludeGroups", query.excludeGroups.join(","));
      if (query.relationship) params.set("relationship", query.relationship);
      if (query.activity) params.set("activity", query.activity);
      if (query.metadata) params.set("metadata", query.metadata);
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

  const setSort = useCallback((sort: PeopleSort) => {
    setQuery((current) => ({ ...current, sort, page: 1 }));
  }, []);

  const patchQuery = useCallback((patch: Partial<PeopleListQuery>) => {
    setQuery((current) => ({ ...current, ...patch, page: patch.page ?? 1 }));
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
    patchQuery,
  };
}
