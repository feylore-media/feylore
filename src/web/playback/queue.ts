import type { PlaybackState } from "./context/playbackReducer";
export type RepeatMode = "off" | "one" | "all";

/**
 * Non-destructive upcoming shuffle: shuffles tracks after `queueIndex` while
 * preserving every duplicate entry's unique queue item ID so original order
 * can be restored cleanly.
 */
export function shuffleUpcoming(state: PlaybackState, random = Math.random) {
  const order = state.queue.map((_, i) => i);
  for (let i = order.length - 1; i > state.queueIndex + 1; i--) {
    const other =
      state.queueIndex + 1 + Math.floor(random() * (i - state.queueIndex));
    [order[i], order[other]] = [order[other]!, order[i]!];
  }
  return order;
}

/**
 * Restores an unshuffled queue order using a snapshot of original item IDs,
 * preserving duplicates and keeping the currently playing track index accurate.
 */
export function restoreQueueOrder<T extends { id: string }>(
  currentQueue: readonly T[],
  originalIds: readonly string[],
  currentItemId: string | null,
): { queue: T[]; queueIndex: number } {
  const byId = new Map(currentQueue.map((item) => [item.id, item]));
  const restored: T[] = [];
  const seen = new Set<string>();
  for (const id of originalIds) {
    const item = byId.get(id);
    if (item) {
      restored.push(item);
      seen.add(id);
    }
  }
  for (const item of currentQueue) {
    if (!seen.has(item.id)) restored.push(item);
  }
  const idx = currentItemId
    ? Math.max(
        0,
        restored.findIndex((item) => item.id === currentItemId),
      )
    : 0;
  return { queue: restored, queueIndex: idx };
}

export function afterTrack(state: PlaybackState, repeat: RepeatMode) {
  if (state.currentItem?.subject.type === "track") {
    if (repeat === "one") return state.queueIndex;
    if (
      repeat === "all" &&
      state.queueIndex === state.queue.length - 1 &&
      state.queue.every((item) => item.subject.type === "track")
    )
      return 0;
  }
  return state.queueIndex + 1 < state.queue.length ? state.queueIndex + 1 : -1;
}
