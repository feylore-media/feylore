import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  type ReactNode,
} from "react";
import { useAuth } from "../app/auth-context";

type RealtimeEventHandler = (data: Record<string, unknown>) => void;

interface RealtimeContextValue {
  subscribe: (eventType: string, handler: RealtimeEventHandler) => () => void;
}

const RealtimeContext = createContext<RealtimeContextValue | null>(null);

const EVENT_TYPES = [
  "realtime.connected",
  "realtime.resync",
  "notification.created",
  "notification.unread_count",
  "message.created",
  "message.updated",
  "message.deleted",
  "message.reaction",
  "conversation.typing",
  "conversation.read",
  "invitation.updated",
  "session.revoked",
] as const;

export function RealtimeProvider({ children }: { children: ReactNode }) {
  const { user } = useAuth();
  const listenersRef = useRef<Map<string, Set<RealtimeEventHandler>>>(
    new Map(),
  );

  const subscribe = useCallback(
    (eventType: string, handler: RealtimeEventHandler) => {
      let set = listenersRef.current.get(eventType);
      if (!set) {
        set = new Set();
        listenersRef.current.set(eventType, set);
      }
      set.add(handler);
      return () => {
        const current = listenersRef.current.get(eventType);
        if (!current) return;
        current.delete(handler);
        if (current.size === 0) {
          listenersRef.current.delete(eventType);
        }
      };
    },
    [],
  );

  useEffect(() => {
    if (!user?.id || typeof EventSource === "undefined") return;

    const es = new EventSource("/api/v1/realtime/stream", {
      withCredentials: true,
    });

    const dispatch = (eventType: string, rawData: string) => {
      let parsed: Record<string, unknown> = {};
      try {
        parsed = JSON.parse(rawData) as Record<string, unknown>;
      } catch {
        // ignore malformed payload
      }
      const handlers = listenersRef.current.get(eventType);
      if (!handlers) return;
      for (const fn of handlers) {
        fn(parsed);
      }
    };

    const listeners: Array<{ type: string; fn: (e: Event) => void }> = [];
    for (const type of EVENT_TYPES) {
      const fn = (e: Event) => {
        const msg = e as MessageEvent<string>;
        dispatch(type, msg.data ?? "{}");
      };
      es.addEventListener(type, fn);
      listeners.push({ type, fn });
    }

    return () => {
      for (const { type, fn } of listeners) {
        es.removeEventListener(type, fn);
      }
      es.close();
    };
  }, [user?.id]);

  const value = useMemo<RealtimeContextValue>(
    () => ({ subscribe }),
    [subscribe],
  );

  return (
    <RealtimeContext.Provider value={value}>
      {children}
    </RealtimeContext.Provider>
  );
}

export function useRealtimeOptional(): RealtimeContextValue | null {
  return useContext(RealtimeContext);
}
