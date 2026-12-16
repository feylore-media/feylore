import { QueryClient } from "@tanstack/react-query";

function shouldRetryQuery(failureCount: number, error: unknown): boolean {
  if (failureCount >= 2) return false;
  const status =
    error instanceof Error && "status" in error
      ? (error as Error & { status?: number }).status
      : undefined;
  return status === undefined || status >= 500;
}

/** Shared browser server-state policy. Keep UI, playback and reader state elsewhere. */
export function createFeyloreQueryClient() {
  return new QueryClient({
    defaultOptions: {
      queries: {
        staleTime: 30_000,
        gcTime: 5 * 60_000,
        retry: shouldRetryQuery,
        refetchOnWindowFocus: true,
        refetchOnReconnect: true,
      },
      mutations: { retry: false },
    },
  });
}

export type FeyloreQueryClient = ReturnType<typeof createFeyloreQueryClient>;
