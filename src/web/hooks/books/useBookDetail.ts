import { useCallback, useMemo } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { BookDetail } from "@shared/books";
import type { ShelfPublic } from "@shared/shelves";
import { useAccountApi } from "../../app/useAccountApi";
import { useAuth } from "../../app/auth-context";
import { accountQueryScope, queryKeys } from "../../query/query-keys";

export function useBookDetail(slug: string | undefined) {
  const { user, loading: authLoading } = useAuth();
  const accountApi = useAccountApi();
  const queryClient = useQueryClient();
  const scope = user ? accountQueryScope(user) : null;
  const enabled = !authLoading && !!scope && !!slug;
  const detailKey = useMemo(
    () =>
      scope && slug
        ? queryKeys.books.detail(scope, slug)
        : ["account", "signed-out", "books", "detail", slug],
    [scope, slug],
  );
  const shelvesKey = useMemo(
    () =>
      scope && slug
        ? queryKeys.books.shelves(scope, slug)
        : ["account", "signed-out", "books", "shelves", slug],
    [scope, slug],
  );

  const bookQuery = useQuery({
    queryKey: detailKey,
    enabled,
    queryFn: async ({ signal }) => {
      const response = await accountApi<{ data: BookDetail }>(
        `/books/${slug}`,
        { signal },
      );
      return response.data;
    },
  });
  const shelvesQuery = useQuery({
    queryKey: shelvesKey,
    enabled,
    queryFn: async ({ signal }) => {
      try {
        const response = await accountApi<{ data: ShelfPublic[] }>(
          `/books/${slug}/shelves`,
          { signal },
        );
        return response.data;
      } catch (error) {
        if (signal.aborted) throw error;
        return [];
      }
    },
  });

  const reloadBook = bookQuery.refetch;
  const reloadShelves = shelvesQuery.refetch;
  const reload = useCallback(() => {
    void reloadBook();
    void reloadShelves();
  }, [reloadBook, reloadShelves]);

  const updateBook = useCallback(
    async (patch: Partial<BookDetail>) => {
      if (!scope || !slug) return;
      await queryClient.cancelQueries({ queryKey: detailKey, exact: true });
      queryClient.setQueryData<BookDetail>(detailKey, (current) =>
        current ? { ...current, ...patch } : current,
      );
      void queryClient.invalidateQueries({
        queryKey: queryKeys.books.listRoot(scope),
      });
      void queryClient.invalidateQueries({ queryKey: detailKey, exact: true });
    },
    [detailKey, queryClient, scope, slug],
  );

  const updateUserState = useCallback(
    async (patch: Partial<BookDetail["userState"]>) => {
      if (!scope || !slug) return;
      await queryClient.cancelQueries({ queryKey: detailKey, exact: true });
      queryClient.setQueryData<BookDetail>(detailKey, (current) =>
        current
          ? { ...current, userState: { ...current.userState, ...patch } }
          : current,
      );
      void queryClient.invalidateQueries({
        queryKey: queryKeys.books.listRoot(scope),
      });
      void queryClient.invalidateQueries({ queryKey: detailKey, exact: true });
    },
    [detailKey, queryClient, scope, slug],
  );

  return {
    book: bookQuery.data ?? null,
    shelves: shelvesQuery.data ?? [],
    loading: authLoading || bookQuery.isPending,
    error: bookQuery.data
      ? null
      : bookQuery.error instanceof Error
        ? bookQuery.error.message
        : null,
    refreshError:
      bookQuery.data && bookQuery.error instanceof Error
        ? bookQuery.error.message
        : null,
    reload,
    updateBook,
    updateUserState,
  };
}
