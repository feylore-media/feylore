import { useCallback, useEffect, useState } from "react";
import type {
  ManualReadingPosition,
  ReadingStatus,
  WorkReadingHistoryPublic,
} from "@shared/reading-history";
import { api } from "../../app/api";

export function useBookReadingHistory(slug: string | undefined) {
  const [history, setHistory] = useState<WorkReadingHistoryPublic | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!slug) return;
    setLoading(true);
    setError(null);
    try {
      const response = await api<{ data: WorkReadingHistoryPublic }>(
        `/books/${slug}/reading-history`,
      );
      setHistory(response.data);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Request failed");
    } finally {
      setLoading(false);
    }
  }, [slug]);

  useEffect(() => {
    void load();
  }, [load]);

  const setStatus = useCallback(
    async (status: ReadingStatus) => {
      if (!slug) return;
      setError(null);
      try {
        const response = await api<{ data: WorkReadingHistoryPublic }>(
          `/books/${slug}/reading-status`,
          { method: "PUT", body: JSON.stringify({ status }) },
        );
        setHistory(response.data);
      } catch (reason) {
        setError(reason instanceof Error ? reason.message : "Request failed");
        throw reason;
      }
    },
    [slug],
  );

  const addManualPosition = useCallback(
    async (position: ManualReadingPosition) => {
      if (!slug) return;
      setError(null);
      try {
        const response = await api<{ data: WorkReadingHistoryPublic }>(
          `/books/${slug}/reading-positions`,
          { method: "POST", body: JSON.stringify(position) },
        );
        setHistory(response.data);
      } catch (reason) {
        setError(reason instanceof Error ? reason.message : "Request failed");
        throw reason;
      }
    },
    [slug],
  );

  return {
    history,
    loading,
    error,
    reload: load,
    setStatus,
    addManualPosition,
  };
}
