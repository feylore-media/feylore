import {
  downloadCheckpoint,
  pendingPosition,
  saveDownloadPosition,
} from "../../downloads/position";
import { useEffect, useRef } from "react";
import { progressLocator } from "../timeline";
import { api } from "../../app/api";
import { useAccountApi } from "../../app/useAccountApi";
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
  if (state.positionPending || !shouldSyncProgress(state)) return;
  if (!["playing", "paused", "ended"].includes(state.status)) return;

  const locator = progressLocator(
    item.sources,
    state.trackIndex,
    state.positionSeconds,
    state.durationSeconds,
    state.status === "ended",
  );

  if (item.downloadId) {
    // Once a session has diverged, reconnecting alone must not resume writes.
    const pending =
      !!item.offlineOnly ||
      !navigator.onLine ||
      !!pendingPosition(downloadCheckpoint(item.downloadId));
    saveDownloadPosition(item.downloadId, locator, pending);
    if (pending) return;
  }
  const before = item.downloadId ? downloadCheckpoint(item.downloadId) : null;
  const key = JSON.stringify([item.subject.type, item.subject.id]);
  const write = async () => {
    const enabled = await isProgressSyncEnabled(item);
    if (
      enabled === null &&
      item.downloadId &&
      before === downloadCheckpoint(item.downloadId)
    )
      saveDownloadPosition(item.downloadId, locator, true);
    if (!enabled) return;
    if (item.downloadId && before !== downloadCheckpoint(item.downloadId))
      return;
    const fingerprint = JSON.stringify(locator);
    if (lastCheckpoint.get(item) === fingerprint) return;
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
    } catch {
      if (lastCheckpoint.get(item) === fingerprint) lastCheckpoint.delete(item);
      if (item.downloadId && before === downloadCheckpoint(item.downloadId))
        saveDownloadPosition(item.downloadId, locator, true);
      // Progress sync failures must not interrupt playback
    }
  };
  const previous = writes.get(key);
  const task = previous ? previous.then(write, write) : write();
  writes.set(key, task);
  try {
    await task;
  } finally {
    if (writes.get(key) === task) writes.delete(key);
  }
}

export function usePlaybackProgressSync(state: PlaybackState) {
  const request = useAccountApi();
  const latest = useRef(state);
  latest.current = state;
  const { currentItem, status, positionSeconds, trackIndex } = state;

  // A debounce on timeupdate never fires during continuous playback.
  useEffect(() => {
    if (!currentItem || !shouldSyncProgress({ currentItem })) return;
    if (!requests.has(currentItem)) requests.set(currentItem, request);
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
    };
  }, [currentItem, request]);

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
