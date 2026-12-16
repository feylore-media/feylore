import { useCallback, useMemo } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { BookAnnotationPublic, BookBookmarkPublic } from "@shared/books";
import type {
  ReadingJournalEntryCreate,
  ReadingJournalEntryPublic,
  ReadingJournalEntryUpdate,
} from "@shared/reading-journal";
import { useAccountApi } from "../../app/useAccountApi";
import { useAuth } from "../../app/auth-context";
import { accountQueryScope, queryKeys } from "../../query/query-keys";

interface BookJournalData {
  bookmarks: BookBookmarkPublic[];
  annotations: BookAnnotationPublic[];
  entries: ReadingJournalEntryPublic[];
}

export function useBookJournal(slug: string | undefined) {
  const { user, loading: authLoading } = useAuth();
  const accountApi = useAccountApi();
  const queryClient = useQueryClient();
  const scope = user ? accountQueryScope(user) : null;
  const queryKey = useMemo(
    () =>
      scope && slug
        ? queryKeys.books.journal(scope, slug)
        : ["account", "signed-out", "books", "journal", slug],
    [scope, slug],
  );

  const query = useQuery({
    queryKey,
    enabled: !authLoading && !!scope && !!slug,
    staleTime: 0,
    refetchOnMount: "always",
    queryFn: async ({ signal }): Promise<BookJournalData> => {
      const [bookmarks, annotations, entries] = await Promise.all([
        accountApi<{ data: BookBookmarkPublic[] }>(`/books/${slug}/bookmarks`, {
          signal,
        }),
        accountApi<{ data: BookAnnotationPublic[] }>(
          `/books/${slug}/annotations`,
          { signal },
        ),
        accountApi<{ data: ReadingJournalEntryPublic[] }>(
          `/books/${slug}/journal-entries`,
          { signal },
        ),
      ]);
      return {
        bookmarks: bookmarks.data,
        annotations: annotations.data,
        entries: entries.data,
      };
    },
  });

  const createEntry = useCallback(
    async (input: ReadingJournalEntryCreate) => {
      if (!slug) return;
      await queryClient.cancelQueries({ queryKey, exact: true });
      const response = await accountApi<{ data: ReadingJournalEntryPublic }>(
        `/books/${slug}/journal-entries`,
        { method: "POST", body: JSON.stringify(input) },
      );
      await queryClient.cancelQueries({ queryKey, exact: true });
      queryClient.setQueryData<BookJournalData>(queryKey, (current) =>
        current
          ? {
              ...current,
              entries: [
                response.data,
                ...current.entries.filter(
                  (entry) => entry.id !== response.data.id,
                ),
              ],
            }
          : current,
      );
    },
    [accountApi, queryClient, queryKey, slug],
  );

  const deleteEntry = useCallback(
    async (entryId: string) => {
      if (!slug) return;
      await queryClient.cancelQueries({ queryKey, exact: true });
      await accountApi(`/books/${slug}/journal-entries/${entryId}`, {
        method: "DELETE",
      });
      await queryClient.cancelQueries({ queryKey, exact: true });
      queryClient.setQueryData<BookJournalData>(queryKey, (current) =>
        current
          ? {
              ...current,
              entries: current.entries.filter((entry) => entry.id !== entryId),
            }
          : current,
      );
    },
    [accountApi, queryClient, queryKey, slug],
  );

  const updateEntry = useCallback(
    async (entryId: string, input: ReadingJournalEntryUpdate) => {
      if (!slug) return;
      await queryClient.cancelQueries({ queryKey, exact: true });
      const response = await accountApi<{ data: ReadingJournalEntryPublic }>(
        `/books/${slug}/journal-entries/${entryId}`,
        { method: "PATCH", body: JSON.stringify(input) },
      );
      await queryClient.cancelQueries({ queryKey, exact: true });
      queryClient.setQueryData<BookJournalData>(queryKey, (current) =>
        current
          ? {
              ...current,
              entries: current.entries.map((entry) =>
                entry.id === entryId ? response.data : entry,
              ),
            }
          : current,
      );
    },
    [accountApi, queryClient, queryKey, slug],
  );

  const refetchJournal = query.refetch;
  const reload = useCallback(() => {
    void refetchJournal();
  }, [refetchJournal]);

  return {
    bookmarks: query.data?.bookmarks ?? [],
    annotations: query.data?.annotations ?? [],
    entries: query.data?.entries ?? [],
    loading: authLoading || query.isPending || query.isFetching,
    error: query.error instanceof Error ? query.error.message : null,
    reload,
    createEntry,
    updateEntry,
    deleteEntry,
  };
}
