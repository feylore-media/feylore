import { useQuery } from "@tanstack/react-query";
import type {
  ShelfKind,
  ShelfPublic,
  ShelfVisibility,
} from "@shared/shelves";
import type { ShelfScopeId } from "@shared/shelf-scopes";
import { useAccountApi } from "../../app/useAccountApi";
import { useAuth } from "../../app/auth-context";
import { accountQueryScope, queryKeys } from "../../query/query-keys";

export interface ShelvesDirectoryFilters {
  q?: string;
  scope?: ShelfScopeId;
  kind?: ShelfKind;
  visibility?: ShelfVisibility;
  ownedOnly?: boolean;
  hasRules?: boolean;
  mirrorOnly?: boolean;
  sort?: "name" | "updatedAt" | "createdAt";
  order?: "asc" | "desc";
  limit?: number;
}

export function useShelves(
  scopeOrFilters?: ShelfScopeId | ShelvesDirectoryFilters,
  kindArg?: ShelfKind,
) {
  const { user, loading: authLoading } = useAuth();
  const api = useAccountApi();
  const account = user ? accountQueryScope(user) : null;
  const opts: ShelvesDirectoryFilters =
    typeof scopeOrFilters === "string"
      ? { scope: scopeOrFilters, kind: kindArg }
      : (scopeOrFilters ?? { kind: kindArg });

  const filters = {
    scope: opts.scope ?? null,
    kind: opts.kind ?? null,
    q: opts.q ?? null,
    visibility: opts.visibility ?? null,
    ownedOnly: opts.ownedOnly ?? null,
    hasRules: opts.hasRules ?? null,
    mirrorOnly: opts.mirrorOnly ?? null,
    sort: opts.sort ?? "name",
    order: opts.order ?? "asc",
  };
  const useBoundedDirectory = Boolean(
    opts.q ||
      opts.visibility ||
      opts.ownedOnly !== undefined ||
      opts.hasRules !== undefined ||
      opts.mirrorOnly !== undefined ||
      opts.sort ||
      opts.limit,
  );

  const query = useQuery({
    queryKey: account
      ? queryKeys.account.shelves(account, filters)
      : ["account", "signed-out", "shelves", filters],
    enabled: !authLoading && !!account,
    queryFn: async ({ signal }) => {
      const params = new URLSearchParams();
      if (opts.scope) params.set("scope", opts.scope);
      if (opts.kind) params.set("kind", opts.kind);
      if (useBoundedDirectory) {
        if (opts.q) params.set("q", opts.q);
        if (opts.visibility) params.set("visibility", opts.visibility);
        if (opts.ownedOnly !== undefined)
          params.set("ownedOnly", String(opts.ownedOnly));
        if (opts.hasRules !== undefined)
          params.set("hasRules", String(opts.hasRules));
        if (opts.mirrorOnly !== undefined)
          params.set("mirrorOnly", String(opts.mirrorOnly));
        if (opts.sort) params.set("sort", opts.sort);
        if (opts.order) params.set("order", opts.order);
        params.set("limit", String(opts.limit ?? 100));
      }
      const qs = params.size > 0 ? `?${params.toString()}` : "";
      const response = await api<{
        data: ShelfPublic[];
        page?: { total: number; nextCursor?: string };
      }>(`/shelves${qs}`, {
        signal,
      });
      return response;
    },
  });

  return {
    shelves: query.data?.data ?? [],
    total: query.data?.page?.total ?? query.data?.data.length ?? 0,
    loading: authLoading || query.isPending,
    error: query.isError,
    reload: query.refetch,
  };
}
