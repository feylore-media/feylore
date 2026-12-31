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
      if (snap && userId) {
        setSnapshots((prev) => ({ ...prev, [userId]: snap }));
      }
    } catch {
      // Presence is best-effort
    }
  }, [userId]);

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
              next[ev.userId] = ev.snapshot;
            } else if (ev.type === "presence.removed") {
              next[ev.userId] = null;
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
          const key = parsed.userId;
          setSnapshots((prev) => ({ ...prev, [key]: parsed.snapshot }));
          if (userId && key === userId) {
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
          if (parsed.userId === "*") {
            setSnapshots({});
            setSelfSnapshot(null);
            es.close();
            return;
          }
          setSnapshots((prev) => ({ ...prev, [parsed.userId]: null }));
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
  }, [userId, refreshSelf, syncSubscriptions]);

  const subscribe = useCallback(
    (rawUserId: string) => {
      const targetUserId = rawUserId.trim();
      if (!targetUserId) return () => {};
      const counts = watchCountsRef.current;
      const prevCount = counts.get(targetUserId) ?? 0;
      counts.set(targetUserId, prevCount + 1);
      if (prevCount === 0 && connectionIdRef.current) {
        if (syncTimerRef.current) clearTimeout(syncTimerRef.current);
        syncTimerRef.current = setTimeout(() => {
          syncSubscriptions();
        }, 25);
      }
      return () => {
        const current = counts.get(targetUserId) ?? 0;
        if (current <= 1) {
          counts.delete(targetUserId);
          if (connectionIdRef.current) {
            if (syncTimerRef.current) clearTimeout(syncTimerRef.current);
            syncTimerRef.current = setTimeout(() => {
              syncSubscriptions();
            }, 50);
          }
        } else {
          counts.set(targetUserId, current - 1);
        }
      };
    },
    [syncSubscriptions],
  );

  const getSnapshot = useCallback(
    (targetUserId: string): PresenceSnapshot | null | undefined =>
      snapshots[targetUserId.trim()],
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
      if (userId && res.data.snapshot) {
        setSnapshots((prev) => ({
          ...prev,
          [userId]: res.data.snapshot,
        }));
      }
    },
    [userId],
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
