import { useCallback, useEffect, useMemo } from "react";
import {
  keepPreviousData,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { useSearchParams } from "react-router";
import type { BookListItem, BookSortField } from "@shared/books";
import type { PaginatedResponse } from "@shared/api";
import type { MediaAvailability } from "@shared/settings";
import type { ReadingStatus } from "@shared/reading-history";
import { api } from "../../app/api";
import { useAccountApi } from "../../app/useAccountApi";
import { useAuth } from "../../app/auth-context";
import { accountQueryScope, queryKeys } from "../../query/query-keys";
import { useDebouncedValue } from "./useDebouncedSearchParam";

export interface BooksQueryFilters {
  q?: string;
  sort?: BookSortField;
  order?: "asc" | "desc";
  view?: "all" | "continue" | "recent";
  author?: string;
  series?: string;
  genre?: string;
  readingStatus?: ReadingStatus;
  favorite?: boolean;
  availability?: MediaAvailability;
  physicalFormat?: string;
  physicalLocation?: string;
  onLoan?: boolean;
  signed?: boolean;
}

const SORT_FIELDS: BookSortField[] = [
  "title",
  "author",
  "addedAt",
  "updatedAt",
];
const READING_STATUSES: ReadingStatus[] = [
  "to_read",
  "reading",
  "paused",
  "finished",
  "abandoned",
];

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

  const statusParam = params.get("readingStatus");
  const readingStatus =
    statusParam && READING_STATUSES.includes(statusParam as ReadingStatus)
      ? (statusParam as ReadingStatus)
      : undefined;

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
    readingStatus,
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
  page: number,
  limit: number,
): string {
  const params = new URLSearchParams();
  if (filters.q) params.set("q", filters.q);
  if (filters.sort) params.set("sort", filters.sort);
  if (filters.order) params.set("order", filters.order);
  if (filters.view && filters.view !== "all") params.set("view", filters.view);
  if (filters.author) params.set("author", filters.author);
  if (filters.series) params.set("series", filters.series);
  if (filters.genre) params.set("genre", filters.genre);
  if (filters.readingStatus) params.set("readingStatus", filters.readingStatus);
  if (filters.favorite === true) params.set("favorite", "true");
  else if (filters.favorite === false) params.set("favorite", "false");
  if (filters.availability) params.set("availability", filters.availability);
  if (filters.physicalFormat)
    params.set("physicalFormat", filters.physicalFormat);
  if (filters.physicalLocation)
    params.set("physicalLocation", filters.physicalLocation);
  if (filters.onLoan === true) params.set("onLoan", "true");
  if (filters.signed === true) params.set("signed", "true");
  params.set("page", String(page));
  params.set("limit", String(limit));
  return params.toString();
}

export interface UseBooksQueryOptions {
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
    limit: defaultLimit = 48,
    enabled = true,
    defaultView = "all",
    defaultFavorite,
    defaultSort = "title",
    defaultAvailability = "accessible-digital",
  } = options;

  const [searchParams, setSearchParams] = useSearchParams();

  const page = useMemo(() => {
    const raw = Number(searchParams.get("page") ?? "1");
    return Number.isInteger(raw) && raw >= 1 ? raw : 1;
  }, [searchParams]);

  const pageSize = useMemo(() => {
    const raw = Number(searchParams.get("limit") ?? String(defaultLimit));
    return [12, 24, 48, 96].includes(raw) ? raw : defaultLimit;
  }, [searchParams, defaultLimit]);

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
    () => ({ filters: effectiveFilters, page, limit: pageSize }),
    [effectiveFilters, page, pageSize],
  );
  const queryKey = useMemo(
    () =>
      scope
        ? queryKeys.books.list(scope, queryKeyFilters)
        : ["account", "signed-out", "books", "list", queryKeyFilters],
    [scope, queryKeyFilters],
  );

  const query = useQuery({
    queryKey,
    enabled: enabled && !authLoading && !!scope,
    placeholderData: keepPreviousData,
    queryFn: async ({ signal }) => {
      const qs = buildQueryString(effectiveFilters, page, pageSize);
      return accountApi<PaginatedResponse<BookListItem>>(`/books?${qs}`, {
        signal,
      });
    },
  });

  const books = query.data?.data ?? [];
  const total = query.data?.page.total ?? books.length;
  const totalPages =
    query.data?.page.totalPages ??
    (total === 0 ? 0 : Math.ceil(total / pageSize));
  const loading = authLoading || (query.isPending && !query.data);
  const fetching = query.isFetching;
  const error = query.error instanceof Error ? query.error.message : null;

  const setPage = useCallback(
    (nextPage: number) => {
      const safe = Math.max(1, nextPage);
      setSearchParams((prev) => {
        const next = new URLSearchParams(prev);
        if (safe === 1) next.delete("page");
        else next.set("page", String(safe));
        return next;
      });
    },
    [setSearchParams],
  );

  const setPageSize = useCallback(
    (nextSize: number) => {
      setSearchParams((prev) => {
        const next = new URLSearchParams(prev);
        if (nextSize === defaultLimit) next.delete("limit");
        else next.set("limit", String(nextSize));
        next.delete("page");
        return next;
      });
    },
    [setSearchParams, defaultLimit],
  );

  // Auto-recover if a deletion or filter leaves the user stranded beyond totalPages
  useEffect(() => {
    if (
      !query.isPending &&
      !query.isPlaceholderData &&
      totalPages > 0 &&
      page > totalPages
    ) {
      setPage(totalPages);
    }
  }, [query.isPending, query.isPlaceholderData, totalPages, page, setPage]);

  const reload = useCallback(() => {
    void queryClient.invalidateQueries({ queryKey, exact: true });
  }, [queryClient, queryKey]);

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
        apply("readingStatus", "readingStatus");
        apply("favorite", "favorite");
        apply("availability", "availability");
        apply("physicalFormat", "physicalFormat");
        apply("physicalLocation", "physicalLocation");
        apply("onLoan", "onLoan");
        apply("signed", "signed");
        next.delete("page");
        next.delete("cursor");
        return next;
      });
    },
    [setSearchParams],
  );

  const clearFilters = useCallback(() => {
    setSearchParams((prev) => {
      const next = new URLSearchParams();
      const layout = prev.get("layout");
      if (layout) next.set("layout", layout);
      if (defaultView && defaultView !== "all") next.set("view", defaultView);
      if (defaultFavorite === true) next.set("favorite", "true");
      return next;
    });
  }, [setSearchParams, defaultView, defaultFavorite]);

  const setSearchInput = useCallback(
    (q: string) => {
      setSearchParams(
        (prev) => {
          const next = new URLSearchParams(prev);
          if (q) next.set("q", q);
          else next.delete("q");
          next.delete("page");
          next.delete("cursor");
          return next;
        },
        { replace: true },
      );
    },
    [setSearchParams],
  );

  const hasActiveFilters = Boolean(
    filters.q ||
    filters.author ||
    filters.series ||
    filters.genre ||
    filters.readingStatus ||
    filters.physicalFormat ||
    filters.physicalLocation ||
    filters.onLoan ||
    filters.signed ||
    (filters.availability && filters.availability !== defaultAvailability) ||
    (filters.favorite !== undefined && filters.favorite !== defaultFavorite) ||
    (filters.view && filters.view !== defaultView),
  );

  return {
    books,
    loading,
    fetching,
    error,
    page,
    pageSize,
    total,
    totalPages,
    filters,
    rawQ,
    setPage,
    setPageSize,
    reload,
    setFilter,
    clearFilters,
    setSearchInput,
    hasActiveFilters,
  };
}

export async function fetchBooks(
  filters: BooksQueryFilters & { limit?: number; page?: number },
): Promise<BookListItem[]> {
  const qs = buildQueryString(filters, filters.page ?? 1, filters.limit ?? 12);
  const res = await api<PaginatedResponse<BookListItem>>(`/books?${qs}`);
  return res.data;
}
