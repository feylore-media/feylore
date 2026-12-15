import { useCallback, useEffect, useRef, useState } from "react";
import type { AlbumDetail } from "@shared/music";
import { useAccountApi } from "../../app/useAccountApi";

export function useAlbumDetail(slug: string | undefined) {
  const api = useAccountApi();
  const [album, setAlbum] = useState<AlbumDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const request = useRef<AbortController | null>(null);
  const load = useCallback(() => {
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    const { signal } = controller;
    if (!slug) return;
    setLoading(true);
    setError(null);
    void api<{ data: AlbumDetail }>(`/music/albums/${slug}`, { signal })
      .then((r) => {
        if (!signal.aborted) setAlbum(r.data);
      })
      .catch((e: Error) => {
        if (signal.aborted) return;
        setError(e.message);
        setAlbum(null);
      })
      .finally(() => {
        if (!signal.aborted) setLoading(false);
      });
  }, [slug, api]);

  useEffect(() => {
    load();
    return () => request.current?.abort();
  }, [load]);

  const updateUserState = useCallback(
    (id: string, patch: Partial<AlbumDetail["userState"]>) => {
      setAlbum((a) =>
        a?.id === id ? { ...a, userState: { ...a.userState, ...patch } } : a,
      );
    },
    [],
  );

  return {
    album: album?.slug === slug ? album : null,
    loading,
    error,
    reload: load,
    updateUserState,
  };
}
