import {
  downloadCheckpoint,
  pendingPosition,
  saveDownloadPosition,
} from "../../downloads/position";
import { useEffect, useMemo, useRef } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { progressLocator } from "../timeline";
import { api } from "../../app/api";
import { useAccountApi } from "../../app/useAccountApi";
import { useAuth } from "../../app/auth-context";
import { accountQueryScope, queryKeys } from "../../query/query-keys";
const requests = new WeakMap<
  NonNullable<PlaybackState["currentItem"]>,
  typeof api
>();
import type { PlaybackState } from "../context/playbackReducer";

const CHECKPOINT_MS = 15000;

const lastCheckpoint = new WeakMap<
  NonNullable<PlaybackState["currentItem"]>,
  string
>();
// Serialize by subject even when the user reopens it in a new queue item.
const writes = new Map<string, Promise<void>>();
const afterProgressWrite = new WeakMap<
  NonNullable<PlaybackState["currentItem"]>,
  () => void
>();
// Only this tab can continue a write it still owns. A reload or another tab
// sees an unacknowledged snapshot as pending review.
const inFlight = new Map<string, string>();
const settings = new WeakMap<
  NonNullable<PlaybackState["currentItem"]>,
  Promise<boolean | null>
>();

function isProgressSyncEnabled(
  item: NonNullable<PlaybackState["currentItem"]>,
): Promise<boolean | null> {
  const cached = settings.get(item);
  if (cached) return cached;
  const pending = (requests.get(item) ?? api)<{
    data: { progressSyncEnabled: boolean };
  }>("/settings/playback")
    .then((res) => res.data.progressSyncEnabled)
    .catch(() => {
      settings.delete(item);
      return null;
    });
  settings.set(item, pending);
  return pending;
}

function shouldSyncProgress(
  state: Pick<PlaybackState, "currentItem">,
): boolean {
  const item = state.currentItem;
  if (!item) return false;
  if (item.subject.type === "live_tv_channel") return false;
  return true;
}

export async function flushPlaybackProgress(
  state: PlaybackState,
  keepalive = false,
): Promise<void> {
  const item = state.currentItem;
  if (!item) return;
  const progressWriteRefresh = afterProgressWrite.get(item);
  if (state.positionPending || !shouldSyncProgress(state)) return;
  if (!["playing", "paused", "ended"].includes(state.status)) return;

  const locator = progressLocator(
    item.sources,
    state.trackIndex,
    state.positionSeconds,
    state.durationSeconds,
    state.status === "ended",
  );

  const id = item.downloadId;
  if (id) {
    const saved = downloadCheckpoint(id);
    if (
      item.offlineOnly ||
      !navigator.onLine ||
      (pendingPosition(saved) && inFlight.get(id) !== saved)
    ) {
      saveDownloadPosition(id, locator, true);
      return;
    }
    // Persist before even the settings lookup. pagehide can terminate the
    // promise chain while a previous PUT is still outstanding.
    saveDownloadPosition(id, locator, true, crypto.randomUUID());
  }
  const before = id ? downloadCheckpoint(id) : null;
  if (id && before) inFlight.set(id, before);
  const acknowledge = () => {
    if (id && before && before === downloadCheckpoint(id))
      saveDownloadPosition(id, locator);
  };
  const key = JSON.stringify([item.subject.type, item.subject.id]);
  const write = async () => {
    const enabled = await isProgressSyncEnabled(item);
    if (enabled === null) return;
    if (id && before !== downloadCheckpoint(id)) return;
    const fingerprint = JSON.stringify(locator);
    // When sync is explicitly disabled the position stays device-only.
    if (!enabled || lastCheckpoint.get(item) === fingerprint) {
      acknowledge();
      return;
    }
    lastCheckpoint.set(item, fingerprint);
    try {
      await (requests.get(item) ?? api)("/playback/progress", {
        method: "PUT",
        ...(keepalive ? { keepalive: true } : {}),
        body: JSON.stringify({
          subjectType: item.subject.type,
          subjectId: item.subject.id,
          representationId: item.representationId,
          locator,
        }),
      });
      acknowledge();
      progressWriteRefresh?.();
    } catch {
      if (lastCheckpoint.get(item) === fingerprint) lastCheckpoint.delete(item);
      // Progress sync failures must not interrupt playback
    }
  };
  const previous = writes.get(key);
  const task = previous ? previous.then(write, write) : write();
  writes.set(key, task);
  try {
    await task;
  } finally {
    if (id && inFlight.get(id) === before) inFlight.delete(id);
    if (writes.get(key) === task) writes.delete(key);
  }
}

export function usePlaybackProgressSync(state: PlaybackState) {
  const request = useAccountApi();
  const queryClient = useQueryClient();
  const { user } = useAuth();
  const scope = useMemo(() => (user ? accountQueryScope(user) : null), [user]);
  const latest = useRef(state);
  latest.current = state;
  const { currentItem, status, positionSeconds, trackIndex } = state;

  // A debounce on timeupdate never fires during continuous playback.
  useEffect(() => {
    if (!currentItem || !shouldSyncProgress({ currentItem })) return;
    if (!requests.has(currentItem)) requests.set(currentItem, request);
    if (
      (currentItem.subject.type === "tv_episode" ||
        currentItem.subject.type === "audiobook") &&
      scope
    ) {
      const invalidateProgress = () => {
        void queryClient.invalidateQueries({
          queryKey:
            currentItem.subject.type === "tv_episode"
              ? queryKeys.tv.root(scope)
              : queryKeys.audiobooks.root(scope),
        });
      };
      afterProgressWrite.set(currentItem, invalidateProgress);
    }
    if (
      !currentItem.offlineOnly &&
      (!currentItem.downloadId || navigator.onLine)
    )
      void isProgressSyncEnabled(currentItem);
    const checkpoint = () => {
      if (latest.current.status !== "ended")
        void flushPlaybackProgress(latest.current, true);
    };
    const onVisibility = () => {
      if (document.visibilityState === "hidden") checkpoint();
    };
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("pagehide", checkpoint);
    return () => {
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("pagehide", checkpoint);
      afterProgressWrite.delete(currentItem);
    };
  }, [currentItem, request, queryClient, scope]);

  useEffect(() => {
    if (
      !currentItem ||
      status !== "playing" ||
      !shouldSyncProgress({ currentItem })
    )
      return;
    const timer = setInterval(
      () => void flushPlaybackProgress(latest.current),
      CHECKPOINT_MS,
    );
    return () => clearInterval(timer);
  }, [currentItem, status]);

  useEffect(() => {
    if (status !== "paused") return;
    const timer = setTimeout(
      () => void flushPlaybackProgress(latest.current),
      500,
    );
    return () => clearTimeout(timer);
  }, [currentItem, status, positionSeconds, trackIndex]);
}
