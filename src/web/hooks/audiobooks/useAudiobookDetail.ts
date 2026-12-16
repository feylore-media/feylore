import { useCallback, useMemo } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { AudiobookDetail } from "@shared/audiobooks";
import { useAccountApi } from "../../app/useAccountApi";
import { useAuth } from "../../app/auth-context";
import { accountQueryScope, queryKeys } from "../../query/query-keys";

export function useAudiobookDetail(slug: string | undefined) {
  const { user, loading: authLoading } = useAuth();
  const accountApi = useAccountApi();
  const queryClient = useQueryClient();
  const scope = user ? accountQueryScope(user) : null;
  const enabled = !authLoading && !!scope && !!slug;
  const detailKey = useMemo(
    () =>
      scope && slug
        ? queryKeys.audiobooks.detail(scope, slug)
        : ["account", "signed-out", "audiobooks", "detail", slug],
    [scope, slug],
  );

  const audiobookQuery = useQuery({
    queryKey: detailKey,
    enabled,
    queryFn: async ({ signal }) => {
      const response = await accountApi<{ data: AudiobookDetail }>(
        `/audiobooks/${slug}`,
        { signal },
      );
      return response.data;
    },
  });

  const refetchAudiobook = audiobookQuery.refetch;
  const reload = useCallback(() => {
    void refetchAudiobook();
  }, [refetchAudiobook]);

  const updateAudiobook = useCallback(
    async (patch: Partial<AudiobookDetail>) => {
      if (!scope || !slug) return;
      await queryClient.cancelQueries({ queryKey: detailKey, exact: true });
      queryClient.setQueryData<AudiobookDetail>(detailKey, (current) =>
        current ? { ...current, ...patch } : current,
      );
      void queryClient.invalidateQueries({
        queryKey: queryKeys.audiobooks.listRoot(scope),
      });
    },
    [detailKey, queryClient, scope, slug],
  );

  const updateUserState = useCallback(
    async (patch: Partial<AudiobookDetail["userState"]>) => {
      if (!scope || !slug) return;
      await queryClient.cancelQueries({ queryKey: detailKey, exact: true });
      queryClient.setQueryData<AudiobookDetail>(detailKey, (current) =>
        current
          ? { ...current, userState: { ...current.userState, ...patch } }
          : current,
      );
      void queryClient.invalidateQueries({
        queryKey: queryKeys.audiobooks.listRoot(scope),
      });
    },
    [detailKey, queryClient, scope, slug],
  );

  return {
    audiobook: audiobookQuery.data ?? null,
    loading: authLoading || audiobookQuery.isPending,
    error: audiobookQuery.data
      ? null
      : audiobookQuery.error instanceof Error
        ? audiobookQuery.error.message
        : null,
    refreshError:
      audiobookQuery.data && audiobookQuery.error instanceof Error
        ? audiobookQuery.error.message
        : null,
    reload,
    updateAudiobook,
    updateUserState,
  };
}
