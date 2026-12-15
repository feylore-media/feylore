import type { PlaybackState } from "./context/playbackReducer";
export type RepeatMode = "off" | "one" | "all";
export function shuffleUpcoming(state: PlaybackState, random = Math.random) {
  const order = state.queue.map((_, i) => i);
  for (let i = order.length - 1; i > state.queueIndex + 1; i--) {
    const other =
      state.queueIndex + 1 + Math.floor(random() * (i - state.queueIndex));
    [order[i], order[other]] = [order[other]!, order[i]!];
  }
  return order;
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
