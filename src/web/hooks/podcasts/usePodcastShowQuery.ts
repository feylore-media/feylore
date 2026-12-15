import {
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import type { PaginatedResponse } from "@shared/api";
import type {
  PodcastEpisodeListItem,
  PodcastShowDetail,
} from "@shared/podcasts";
import { useAccountApi } from "../../app/useAccountApi";
import { useAuth } from "../../app/auth-context";
import { accountQueryScope, queryKeys } from "../../query/query-keys";

const EPISODE_PAGE_SIZE = 50;

export function usePodcastShowQuery(slug: string) {
  const { user, loading } = useAuth();
  const accountApi = useAccountApi();
  const scope = user ? accountQueryScope(user) : null;
  const enabled = !loading && !!scope && !!slug;
  const showQuery = useQuery({
    queryKey: scope
      ? queryKeys.podcasts.show(scope, slug)
      : ["account", "signed-out", "podcasts", "show", slug],
    enabled,
    queryFn: async ({ signal }) => {
      const response = await accountApi<{ data: PodcastShowDetail }>(
        `/podcasts/${encodeURIComponent(slug)}`,
        { signal },
      );
      return response.data;
    },
  });
  const episodesQuery = useInfiniteQuery({
    queryKey: scope
      ? queryKeys.podcasts.episodes(scope, slug, EPISODE_PAGE_SIZE)
      : [
          "account",
          "signed-out",
          "podcasts",
          "episodes",
          slug,
          EPISODE_PAGE_SIZE,
        ],
    enabled,
    initialPageParam: undefined as string | undefined,
    queryFn: async ({ pageParam, signal }) => {
      const params = new URLSearchParams({ limit: String(EPISODE_PAGE_SIZE) });
      if (pageParam) params.set("cursor", pageParam);
      return accountApi<PaginatedResponse<PodcastEpisodeListItem>>(
        `/podcasts/${encodeURIComponent(slug)}/episodes?${params}`,
        { signal },
      );
    },
    getNextPageParam: (lastPage) => lastPage.page.nextCursor ?? undefined,
  });
  const queryClient = useQueryClient();
  const unsubscribe = useMutation({
    mutationFn: () =>
      accountApi(`/podcasts/${encodeURIComponent(slug)}/subscribe`, {
        method: "DELETE",
      }),
    onSuccess: async () => {
      if (!scope) return;
      await Promise.all([
        queryClient.invalidateQueries({
          queryKey: queryKeys.podcasts.show(scope, slug),
        }),
        queryClient.invalidateQueries({
          queryKey: queryKeys.podcasts.subscribed(scope),
        }),
      ]);
    },
  });

  return {
    show: showQuery.data ?? null,
    showQuery,
    episodes: episodesQuery.data?.pages.flatMap((page) => page.data) ?? [],
    episodesQuery,
    unsubscribe,
  };
}
