import { useQuery } from "@tanstack/react-query";
import type { ShelfPublic } from "@shared/shelves";
import type { ShelfKind } from "@shared/shelves";
import type { ShelfScopeId } from "@shared/shelf-scopes";
import { useAccountApi } from "../../app/useAccountApi";
import { useAuth } from "../../app/auth-context";
import { accountQueryScope, queryKeys } from "../../query/query-keys";

export function useShelves(scope?: ShelfScopeId, kind?: ShelfKind) {
  const { user, loading: authLoading } = useAuth();
  const api = useAccountApi();
  const account = user ? accountQueryScope(user) : null;
  const filters = { scope: scope ?? null, kind: kind ?? null };
  const query = useQuery({
    queryKey: account
      ? queryKeys.account.shelves(account, filters)
      : ["account", "signed-out", "shelves", filters],
    enabled: !authLoading && !!account,
    queryFn: async ({ signal }) => {
      const params = new URLSearchParams();
      if (scope) params.set("scope", scope);
      if (kind) params.set("kind", kind);
      const query = params.size > 0 ? `?${params.toString()}` : "";
      const response = await api<{ data: ShelfPublic[] }>(`/shelves${query}`, {
        signal,
      });
      return response.data;
    },
  });

  return {
    shelves: query.data ?? [],
    loading: authLoading || query.isPending,
    error: query.isError,
    reload: query.refetch,
  };
}
