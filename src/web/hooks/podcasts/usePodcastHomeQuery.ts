import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type {
  PodcastContinueListeningItem,
  PodcastShowListItem,
} from "@shared/podcasts";
import { useAccountApi } from "../../app/useAccountApi";
import { useAuth } from "../../app/auth-context";
import { accountQueryScope, queryKeys } from "../../query/query-keys";

export function usePodcastHomeQuery() {
  const { user, loading } = useAuth();
  const accountApi = useAccountApi();
  const queryClient = useQueryClient();
  const scope = user ? accountQueryScope(user) : null;
  const enabled = !loading && !!scope;
  const subscribedQuery = useQuery({
    queryKey: scope
      ? queryKeys.podcasts.subscribed(scope)
      : ["account", "signed-out", "podcasts", "subscribed"],
    enabled,
    queryFn: async ({ signal }) => {
      const response = await accountApi<{ data: PodcastShowListItem[] }>(
        "/podcasts",
        { signal },
      );
      return response.data;
    },
  });
  const continueQuery = useQuery({
    queryKey: scope
      ? queryKeys.podcasts.continueListening(scope)
      : ["account", "signed-out", "podcasts", "continue-listening"],
    enabled,
    queryFn: async ({ signal }) => {
      const response = await accountApi<{
        data: PodcastContinueListeningItem[];
      }>("/podcasts/continue-listening", { signal });
      return response.data;
    },
  });
  const subscribe = useMutation({
    mutationFn: async (feedUrl: string) => {
      const response = await accountApi<{ data: PodcastShowListItem }>(
        "/podcasts/subscribe",
        { method: "POST", body: JSON.stringify({ feedUrl }) },
      );
      return response.data;
    },
    onSuccess: async (show) => {
      if (scope) {
        await Promise.all([
          queryClient.invalidateQueries({
            queryKey: queryKeys.podcasts.show(scope, show.slug),
          }),
          queryClient.invalidateQueries({
            queryKey: queryKeys.podcasts.subscribed(scope),
          }),
        ]);
      }
    },
  });

  return {
    shows: subscribedQuery.data ?? [],
    continueItems: continueQuery.data ?? [],
    isPending: subscribedQuery.isPending || continueQuery.isPending,
    error: subscribe.error ?? subscribedQuery.error ?? continueQuery.error,
    subscribe,
  };
}
