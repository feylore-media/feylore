import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import type {
  PresenceAvailabilityMode,
  PresenceRealtimeEvent,
  PresenceSnapshot,
  PresenceStatusUpdateInput,
} from "@shared/presence";
import { api } from "../app/api";
import { useAuth } from "../app/auth-context";
import { PresenceStreamContext } from "./presence-stream-context";

/**
 * Shared SSE presence stream provider — opens at most one EventSource per
 * authenticated application shell and clears state on logout / account switch.
 */
export function PresenceStreamProvider({ children }: { children: ReactNode }) {
  const { user } = useAuth();
  const userId = user?.id ?? null;
  const selfUsername = user?.username?.toLowerCase() ?? null;

  const [snapshots, setSnapshots] = useState<
    Record<string, PresenceSnapshot | null>
  >({});
  const [selfSnapshot, setSelfSnapshot] = useState<PresenceSnapshot | null>(
    null,
  );
  const [availabilityMode, setAvailabilityMode] =
    useState<PresenceAvailabilityMode>("auto");

  const watchCountsRef = useRef<Map<string, number>>(new Map());
  const connectionIdRef = useRef<string | null>(null);
  const syncTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const refreshSelf = useCallback(async () => {
    if (!userId) return;
    try {
      const res = await api<{
        data: { snapshot?: PresenceSnapshot | null };
      }>("/presence/me");
      const snap = res.data.snapshot ?? null;
      setSelfSnapshot(snap);
      if (snap?.availabilityMode) {
        setAvailabilityMode(snap.availabilityMode);
      }
      if (snap && selfUsername) {
        setSnapshots((prev) => ({ ...prev, [selfUsername]: snap }));
      }
    } catch {
      // Presence is best-effort
    }
  }, [userId, selfUsername]);

  const syncSubscriptions = useCallback(() => {
    const connectionId = connectionIdRef.current;
    if (!connectionId || !userId) return;
    const watch = Array.from(watchCountsRef.current.keys()).slice(0, 50);
    void api<{ data: { snapshots?: PresenceRealtimeEvent[] } }>(
      "/presence/subscriptions",
      {
        method: "POST",
        body: JSON.stringify({ connectionId, watch }),
      },
    )
      .then((res) => {
        const list = res.data.snapshots ?? [];
        if (list.length === 0) return;
        setSnapshots((prev) => {
          const next = { ...prev };
          for (const ev of list) {
            if (
              ev.type === "presence.updated" ||
              ev.type === "presence.snapshot"
            ) {
              next[ev.username.toLowerCase()] = ev.snapshot;
            } else if (ev.type === "presence.removed") {
              next[ev.username.toLowerCase()] = null;
            }
          }
          return next;
        });
      })
      .catch(() => undefined);
  }, [userId]);

  useEffect(() => {
    setSnapshots({});
    setSelfSnapshot(null);
    setAvailabilityMode("auto");
    connectionIdRef.current = null;
    if (!userId || typeof EventSource === "undefined") return;

    void refreshSelf();

    const initialWatch = Array.from(watchCountsRef.current.keys())
      .slice(0, 50)
      .join(",");
    const url = initialWatch
      ? `/api/v1/presence/stream?watch=${encodeURIComponent(initialWatch)}`
      : "/api/v1/presence/stream";

    const es = new EventSource(url, { withCredentials: true });

    es.addEventListener("connected", (evt) => {
      try {
        const parsed = JSON.parse((evt as MessageEvent).data) as {
          connectionId?: string;
        };
        if (parsed.connectionId) {
          connectionIdRef.current = parsed.connectionId;
          syncSubscriptions();
        }
      } catch {
        // ignore malformed event
      }
    });

    const handleSnapshotEvent = (evt: Event) => {
      try {
        const parsed = JSON.parse(
          (evt as MessageEvent).data,
        ) as PresenceRealtimeEvent;
        if (
          parsed.type === "presence.snapshot" ||
          parsed.type === "presence.updated"
        ) {
          const key = parsed.username.toLowerCase();
          setSnapshots((prev) => ({ ...prev, [key]: parsed.snapshot }));
          if (selfUsername && key === selfUsername) {
            setSelfSnapshot(parsed.snapshot);
          }
        }
      } catch {
        // ignore
      }
    };

    es.addEventListener("presence.snapshot", handleSnapshotEvent);
    es.addEventListener("presence.updated", handleSnapshotEvent);
    es.addEventListener("presence.removed", (evt) => {
      try {
        const parsed = JSON.parse(
          (evt as MessageEvent).data,
        ) as PresenceRealtimeEvent;
        if (parsed.type === "presence.removed") {
          if (parsed.username === "*") {
            setSnapshots({});
            setSelfSnapshot(null);
            es.close();
            return;
          }
          const key = parsed.username.toLowerCase();
          setSnapshots((prev) => ({ ...prev, [key]: null }));
        }
      } catch {
        // ignore
      }
    });

    return () => {
      if (syncTimerRef.current) {
        clearTimeout(syncTimerRef.current);
        syncTimerRef.current = null;
      }
      connectionIdRef.current = null;
      es.close();
    };
  }, [userId, selfUsername, refreshSelf, syncSubscriptions]);

  const subscribe = useCallback(
    (rawUsername: string) => {
      const username = rawUsername.trim().toLowerCase();
      if (!username) return () => {};
      const counts = watchCountsRef.current;
      const prevCount = counts.get(username) ?? 0;
      counts.set(username, prevCount + 1);
      if (prevCount === 0 && connectionIdRef.current) {
        if (syncTimerRef.current) clearTimeout(syncTimerRef.current);
        syncTimerRef.current = setTimeout(() => {
          syncSubscriptions();
        }, 25);
      }
      return () => {
        const current = counts.get(username) ?? 0;
        if (current <= 1) {
          counts.delete(username);
          if (connectionIdRef.current) {
            if (syncTimerRef.current) clearTimeout(syncTimerRef.current);
            syncTimerRef.current = setTimeout(() => {
              syncSubscriptions();
            }, 50);
          }
        } else {
          counts.set(username, current - 1);
        }
      };
    },
    [syncSubscriptions],
  );

  const getSnapshot = useCallback(
    (username: string): PresenceSnapshot | null | undefined =>
      snapshots[username.trim().toLowerCase()],
    [snapshots],
  );

  const updateStatus = useCallback(
    async (input: PresenceStatusUpdateInput) => {
      const res = await api<{
        data: {
          status: { availabilityMode: PresenceAvailabilityMode };
          snapshot: PresenceSnapshot | null;
        };
      }>("/presence/status", {
        method: "PATCH",
        body: JSON.stringify(input),
      });
      setAvailabilityMode(res.data.status.availabilityMode);
      setSelfSnapshot(res.data.snapshot);
      if (selfUsername && res.data.snapshot) {
        setSnapshots((prev) => ({
          ...prev,
          [selfUsername]: res.data.snapshot,
        }));
      }
    },
    [selfUsername],
  );

  const value = useMemo(
    () => ({
      selfSnapshot,
      availabilityMode,
      subscribe,
      getSnapshot,
      updateStatus,
      refreshSelf,
    }),
    [
      selfSnapshot,
      availabilityMode,
      subscribe,
      getSnapshot,
      updateStatus,
      refreshSelf,
    ],
  );

  return (
    <PresenceStreamContext.Provider value={value}>
      {children}
    </PresenceStreamContext.Provider>
  );
}
