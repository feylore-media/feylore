import { useEffect, useState } from "react";
import type { PresenceSnapshot } from "@shared/presence";
import { api } from "../app/api";
import { usePresenceStream } from "./presence-stream-context";

/**
 * Subscribe to a target user's presence snapshot through the shared shell SSE
 * stream, with an initial HTTP fetch fallback.
 */
export function useWatchedPresence(
  username: string,
): PresenceSnapshot | null | undefined {
  const ctx = usePresenceStream();
  const [fallback, setFallback] = useState<PresenceSnapshot | null | undefined>(
    undefined,
  );

  const subscribe = ctx?.subscribe;
  useEffect(() => {
    if (!subscribe) return;
    return subscribe(username);
  }, [subscribe, username]);

  const streamSnapshot = ctx ? ctx.getSnapshot(username) : undefined;

  useEffect(() => {
    if (streamSnapshot !== undefined) return;
    let active = true;
    setFallback(undefined);
    void api<{ data: unknown; snapshot?: PresenceSnapshot | null }>(
      `/profiles/${encodeURIComponent(username)}/presence`,
    )
      .then((res) => {
        if (active) setFallback(res.snapshot ?? null);
      })
      .catch(() => {
        if (active) setFallback(null);
      });
    return () => {
      active = false;
    };
  }, [username, streamSnapshot]);

  return streamSnapshot !== undefined ? streamSnapshot : fallback;
}
