import { useCallback, useMemo } from "react";
import { useInfiniteQuery, useQueryClient } from "@tanstack/react-query";
import { useSearchParams } from "react-router";
import type { BookListItem, BookSortField } from "@shared/books";
import type { PaginatedResponse } from "@shared/api";
import type { MediaAvailability } from "@shared/settings";
import { api } from "../../app/api";
import { useAccountApi } from "../../app/useAccountApi";
import { useAuth } from "../../app/auth-context";
import { accountQueryScope, queryKeys } from "../../query/query-keys";
import { getNextPageCursor } from "../../query/pagination";
import { useDebouncedValue } from "./useDebouncedSearchParam";

export interface BooksQueryFilters {
  q?: string;
  sort?: BookSortField;
  order?: "asc" | "desc";
  view?: "all" | "continue" | "recent";
  author?: string;
  series?: string;
  genre?: string;
  favorite?: boolean;
  availability?: MediaAvailability;
  physicalFormat?: string;
  physicalLocation?: string;
  onLoan?: boolean;
  signed?: boolean;
}

const SORT_FIELDS: BookSortField[] = ["title", "addedAt", "updatedAt"];

function parseFilters(
  params: URLSearchParams,
  defaults: BooksQueryFilters,
  defaultAvailability: MediaAvailability,
): BooksQueryFilters {
  const sortParam = params.get("sort");
  const sort =
    sortParam && SORT_FIELDS.includes(sortParam as BookSortField)
      ? (sortParam as BookSortField)
      : (defaults.sort ?? "title");

  const orderParam = params.get("order");
  const order = orderParam === "desc" ? "desc" : (defaults.order ?? "asc");

  const viewParam = params.get("view");
  const view =
    viewParam === "continue" || viewParam === "recent"
      ? viewParam
      : (defaults.view ?? "all");

  const favoriteParam = params.get("favorite");
  let favorite: boolean | undefined;
  if (favoriteParam === "true") favorite = true;
  else if (favoriteParam === "false") favorite = false;
  else favorite = defaults.favorite;
  const availabilityParam = params.get("availability");
  const validAvailability: MediaAvailability[] = [
    "accessible-digital",
    "accessible-digital-and-physical",
    "physical-only",
    "all",
  ];
  const availability = validAvailability.includes(
    availabilityParam as MediaAvailability,
  )
    ? (availabilityParam as MediaAvailability)
    : defaultAvailability;

  return {
    q: params.get("q") ?? defaults.q ?? undefined,
    sort,
    order,
    view,
    author: params.get("author") ?? defaults.author ?? undefined,
    series: params.get("series") ?? defaults.series ?? undefined,
    genre: params.get("genre") ?? defaults.genre ?? undefined,
    favorite,
    availability,
    physicalFormat: params.get("physicalFormat") ?? undefined,
    physicalLocation: params.get("physicalLocation") ?? undefined,
    onLoan: params.get("onLoan") === "true" ? true : undefined,
    signed: params.get("signed") === "true" ? true : undefined,
  };
}

function buildQueryString(
  filters: BooksQueryFilters,
  cursor?: string,
  limit?: number,
): string {
  const params = new URLSearchParams();
  if (filters.q) params.set("q", filters.q);
  if (filters.sort) params.set("sort", filters.sort);
  if (filters.order) params.set("order", filters.order);
  if (filters.view && filters.view !== "all") params.set("view", filters.view);
  if (filters.author) params.set("author", filters.author);
  if (filters.series) params.set("series", filters.series);
  if (filters.genre) params.set("genre", filters.genre);
  if (filters.favorite === true) params.set("favorite", "true");
  else if (filters.favorite === false) params.set("favorite", "false");
  if (filters.availability) params.set("availability", filters.availability);
  if (filters.physicalFormat)
    params.set("physicalFormat", filters.physicalFormat);
  if (filters.physicalLocation)
    params.set("physicalLocation", filters.physicalLocation);
  if (filters.onLoan === true) params.set("onLoan", "true");
  if (filters.signed === true) params.set("signed", "true");
  if (cursor) params.set("cursor", cursor);
  if (limit) params.set("limit", String(limit));
  return params.toString();
}

export interface UseBooksQueryOptions {
  /** When true, q is read from URL but debounced before fetching */
  debounceSearch?: boolean;
  limit?: number;
  enabled?: boolean;
  defaultView?: "all" | "continue" | "recent";
  defaultFavorite?: boolean;
  defaultSort?: BookSortField;
  defaultAvailability?: MediaAvailability;
}

export function useBooksQuery(options: UseBooksQueryOptions = {}) {
  const {
    debounceSearch = true,
    limit,
    enabled = true,
    defaultView = "all",
    defaultFavorite,
    defaultSort = "title",
    defaultAvailability = "accessible-digital",
  } = options;

  const [searchParams, setSearchParams] = useSearchParams();
  const filters = useMemo(() => {
    const defaults: BooksQueryFilters = {
      view: defaultView,
      sort: defaultSort,
    };
    if (defaultFavorite === true) defaults.favorite = true;
    return parseFilters(searchParams, defaults, defaultAvailability);
  }, [
    searchParams,
    defaultView,
    defaultFavorite,
    defaultSort,
    defaultAvailability,
  ]);

  const rawQ = filters.q ?? "";
  const debouncedQ = useDebouncedValue(rawQ, debounceSearch ? 300 : 0);
  const effectiveFilters = useMemo(
    () => ({ ...filters, q: debounceSearch ? debouncedQ : rawQ }),
    [filters, debounceSearch, debouncedQ, rawQ],
  );

  const { user, loading: authLoading } = useAuth();
  const accountApi = useAccountApi();
  const queryClient = useQueryClient();
  const scope = user ? accountQueryScope(user) : null;
  const queryKeyFilters = useMemo(
    () => ({ filters: effectiveFilters, limit: limit ?? null }),
    [effectiveFilters, limit],
  );
  const queryKey = useMemo(
    () =>
      scope
        ? queryKeys.books.list(scope, queryKeyFilters)
        : ["account", "signed-out", "books", "list", queryKeyFilters],
    [scope, queryKeyFilters],
  );
  const query = useInfiniteQuery({
    queryKey,
    enabled: enabled && !authLoading && !!scope,
    initialPageParam: undefined as string | undefined,
    queryFn: async ({ pageParam, signal }) => {
      const qs = buildQueryString(effectiveFilters, pageParam, limit);
      return accountApi<PaginatedResponse<BookListItem>>(`/books?${qs}`, {
        signal,
      });
    },
    getNextPageParam: getNextPageCursor,
  });

  const books = useMemo(
    () => query.data?.pages.flatMap((page) => page.data) ?? [],
    [query.data],
  );
  const nextCursor = query.hasNextPage
    ? (query.data?.pages.at(-1)?.page.nextCursor ?? null)
    : null;
  const total = query.data?.pages[0]?.page.total ?? books.length;
  const loading = authLoading || query.isPending;
  const loadingMore = query.isFetchingNextPage;
  const error = query.error instanceof Error ? query.error.message : null;
  const { fetchNextPage, hasNextPage, isFetchingNextPage } = query;

  const loadInitial = useCallback(() => {
    void queryClient.resetQueries({ queryKey, exact: true });
  }, [queryClient, queryKey]);

  const loadMore = useCallback(() => {
    if (hasNextPage && !isFetchingNextPage) {
      void fetchNextPage();
    }
  }, [fetchNextPage, hasNextPage, isFetchingNextPage]);

  const setFilter = useCallback(
    (patch: Partial<BooksQueryFilters>) => {
      setSearchParams((prev) => {
        const next = new URLSearchParams(prev);
        const apply = (key: keyof BooksQueryFilters, param: string) => {
          const val = patch[key];
          if (val === undefined) return;
          if (val === "" || val === false) next.delete(param);
          else if (val === true) next.set(param, "true");
          else next.set(param, String(val));
        };
        apply("q", "q");
        apply("sort", "sort");
        apply("order", "order");
        apply("view", "view");
        apply("author", "author");
        apply("series", "series");
        apply("genre", "genre");
        apply("favorite", "favorite");
        apply("availability", "availability");
        apply("physicalFormat", "physicalFormat");
        apply("physicalLocation", "physicalLocation");
        apply("onLoan", "onLoan");
        apply("signed", "signed");
        next.delete("cursor");
        return next;
      });
    },
    [setSearchParams],
  );

  const clearFilters = useCallback(() => {
    setSearchParams(() => {
      const next = new URLSearchParams();
      if (defaultView && defaultView !== "all") next.set("view", defaultView);
      if (defaultFavorite === true) next.set("favorite", "true");
      return next;
    });
  }, [setSearchParams, defaultView, defaultFavorite]);

  const setSearchInput = useCallback(
    (q: string) => {
      setSearchParams((prev) => {
        const next = new URLSearchParams(prev);
        if (q) next.set("q", q);
        else next.delete("q");
        next.delete("cursor");
        return next;
      });
    },
    [setSearchParams],
  );

  return {
    books,
    loading,
    loadingMore,
    error,
    nextCursor,
    filters: effectiveFilters,
    rawQ,
    loadMore,
    reload: loadInitial,
    setFilter,
    clearFilters,
    setSearchInput,
    hasActiveFilters:
      Boolean(effectiveFilters.q) ||
      Boolean(effectiveFilters.author) ||
      Boolean(effectiveFilters.series) ||
      Boolean(effectiveFilters.genre) ||
      effectiveFilters.favorite === true ||
      Boolean(effectiveFilters.physicalFormat) ||
      Boolean(effectiveFilters.physicalLocation) ||
      effectiveFilters.onLoan === true ||
      effectiveFilters.signed === true ||
      effectiveFilters.availability !== defaultAvailability,
    total,
  };
}

/** One-shot fetch without URL sync (for home sections). */
export async function fetchBooks(
  filters: BooksQueryFilters & { limit?: number },
): Promise<BookListItem[]> {
  const qs = buildQueryString(filters, undefined, filters.limit);
  const r = await api<PaginatedResponse<BookListItem>>(`/books?${qs}`);
  return r.data;
}
