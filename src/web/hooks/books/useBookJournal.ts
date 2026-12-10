import { useCallback, useEffect, useState } from "react";
import type {
  BookAnnotationPublic,
  BookBookmarkPublic,
  BookDetail,
} from "@shared/books";
import type {
  ReadingJournalEntryCreate,
  ReadingJournalEntryPublic,
  ReadingJournalEntryUpdate,
} from "@shared/reading-journal";
import { api } from "../../app/api";

export function useBookJournal(slug: string | undefined) {
  const [book, setBook] = useState<BookDetail | null>(null);
  const [bookmarks, setBookmarks] = useState<BookBookmarkPublic[]>([]);
  const [annotations, setAnnotations] = useState<BookAnnotationPublic[]>([]);
  const [entries, setEntries] = useState<ReadingJournalEntryPublic[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(() => {
    if (!slug) return;
    setLoading(true);
    setError(null);
    void Promise.all([
      api<{ data: BookDetail }>(`/books/${slug}`),
      api<{ data: BookBookmarkPublic[] }>(`/books/${slug}/bookmarks`),
      api<{ data: BookAnnotationPublic[] }>(`/books/${slug}/annotations`),
      api<{ data: ReadingJournalEntryPublic[] }>(
        `/books/${slug}/journal-entries`,
      ),
    ])
      .then(([bookRes, bookmarksRes, annotationsRes, entriesRes]) => {
        setBook(bookRes.data);
        setBookmarks(bookmarksRes.data);
        setAnnotations(annotationsRes.data);
        setEntries(entriesRes.data);
      })
      .catch((e: Error) => {
        setError(e.message);
        setBook(null);
        setBookmarks([]);
        setAnnotations([]);
        setEntries([]);
      })
      .finally(() => setLoading(false));
  }, [slug]);

  useEffect(() => {
    load();
  }, [load]);

  const createEntry = useCallback(
    async (input: ReadingJournalEntryCreate) => {
      if (!slug) return;
      const response = await api<{ data: ReadingJournalEntryPublic }>(
        `/books/${slug}/journal-entries`,
        { method: "POST", body: JSON.stringify(input) },
      );
      setEntries((current) => [response.data, ...current]);
    },
    [slug],
  );

  const deleteEntry = useCallback(
    async (entryId: string) => {
      if (!slug) return;
      await api(`/books/${slug}/journal-entries/${entryId}`, {
        method: "DELETE",
      });
      setEntries((current) => current.filter((entry) => entry.id !== entryId));
    },
    [slug],
  );

  const updateEntry = useCallback(
    async (entryId: string, input: ReadingJournalEntryUpdate) => {
      if (!slug) return;
      const response = await api<{ data: ReadingJournalEntryPublic }>(
        `/books/${slug}/journal-entries/${entryId}`,
        { method: "PATCH", body: JSON.stringify(input) },
      );
      setEntries((current) =>
        current.map((entry) => (entry.id === entryId ? response.data : entry)),
      );
    },
    [slug],
  );

  return {
    book,
    bookmarks,
    annotations,
    entries,
    loading,
    error,
    reload: load,
    createEntry,
    updateEntry,
    deleteEntry,
  };
}
