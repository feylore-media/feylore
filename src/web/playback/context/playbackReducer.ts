import type {
  PlaybackItem,
  PlaybackManifest,
  PlaybackSessionMode,
  PlaybackStatus,
} from "@shared/playback";
import { generateId } from "../utils/id";

type QueueItem = PlaybackItem & { downloadId?: string; offlineOnly?: boolean };
export interface PlaybackState {
  positionPending?: boolean;
  trackIndex: number;
  status: PlaybackStatus;
  currentItem: QueueItem | null;
  positionSeconds: number;
  durationSeconds: number | null;
  queue: QueueItem[];
  queueIndex: number;
  error: string | null;
  expanded: boolean;
  sessionMode: PlaybackSessionMode;
}

export type PlaybackAction =
  | {
      type: "PLAY_MANIFEST";
      manifest: PlaybackManifest;
      downloadId?: string;
      offlineOnly?: boolean;
      append?: boolean;
    }
  | { type: "RESTORE_MUSIC"; tracks: PlaybackManifest[]; index: number }
  | { type: "PLAY_QUEUE_INDEX"; index: number }
  | { type: "PAUSE" }
  | { type: "RESUME" }
  | { type: "SEEK"; positionSeconds: number }
  | { type: "ORDER_QUEUE"; order: number[] }
  | { type: "NEXT" }
  | { type: "PREVIOUS" }
  | { type: "REMOVE_FROM_QUEUE"; index: number }
  | { type: "CLEAR_QUEUE" }
  | { type: "STOP_PLAYBACK" }
  | { type: "SESSION_ENDED" }
  | {
      type: "ENGINE_STATE";
      trackIndex?: number;
      status: PlaybackStatus;
      positionSeconds: number;
      durationSeconds: number | null;
      error: string | null;
    }
  | { type: "SET_EXPANDED"; expanded: boolean }
  | { type: "SET_ERROR"; error: string | null };

export function manifestToItem(manifest: PlaybackManifest): PlaybackItem {
  return {
    ...manifest,
    id: generateId(),
  };
}

export function createInitialPlaybackState(): PlaybackState {
  return {
    status: "idle",
    currentItem: null,
    trackIndex: 0,
    positionSeconds: 0,
    durationSeconds: null,
    queue: [],
    queueIndex: -1,
    error: null,
    expanded: false,
    sessionMode: "ephemeral",
  };
}

export function playbackReducer(
  state: PlaybackState,
  action: PlaybackAction,
): PlaybackState {
  switch (action.type) {
    case "PLAY_MANIFEST": {
      const item: QueueItem = manifestToItem(action.manifest);
      if (action.downloadId) item.downloadId = action.downloadId;
      if (action.offlineOnly) item.offlineOnly = true;
      const sessionMode = action.manifest.sessionMode ?? "ephemeral";
      if (action.append) {
        const queue = [...state.queue, item];
        if (state.queue.length === 0) {
          return {
            ...state,
            queue,
            queueIndex: 0,
            currentItem: item,
            status: "loading",
            positionPending: true,
            trackIndex: 0,
            positionSeconds: 0,
            durationSeconds: null,
            error: null,
            sessionMode,
          };
        }
        return { ...state, queue };
      }
      return {
        ...state,
        queue: [item],
        queueIndex: 0,
        currentItem: item,
        status: "loading",
        positionPending: true,
        trackIndex: 0,
        positionSeconds: 0,
        durationSeconds: null,
        error: null,
        sessionMode,
      };
    }
    case "RESTORE_MUSIC": {
      if (
        !action.tracks[action.index] ||
        !action.tracks.every(
          (track) =>
            track.subject.type === "track" && track.mediaKind === "audio",
        )
      )
        return state;
      return playbackReducer(
        { ...state, queue: action.tracks.map(manifestToItem) },
        { type: "PLAY_QUEUE_INDEX", index: action.index },
      );
    }
    case "PLAY_QUEUE_INDEX": {
      const item = state.queue[action.index];
      if (!item) return state;
      return {
        ...state,
        queueIndex: action.index,
        currentItem: item,
        sessionMode: item?.sessionMode ?? "ephemeral",
        status: "loading",
        positionPending: true,
        trackIndex: 0,
        positionSeconds: 0,
        durationSeconds: null,
        error: null,
      };
    }
    case "PAUSE":
      return state.status === "playing" || state.status === "loading"
        ? { ...state, status: "paused" }
        : state;
    case "RESUME":
      return state.status === "paused"
        ? { ...state, status: "playing" }
        : state;
    case "SEEK":
      return { ...state, positionSeconds: action.positionSeconds };
    case "ORDER_QUEUE": {
      if (
        action.order.length !== state.queue.length ||
        new Set(action.order).size !== action.order.length ||
        action.order.some(
          (value, index) =>
            !state.queue[value] ||
            (index <= state.queueIndex && value !== index),
        )
      )
        return state;
      return {
        ...state,
        queue: action.order.map((index) => state.queue[index]!),
      };
    }
    case "NEXT": {
      if (state.queueIndex >= state.queue.length - 1) return state;
      const nextIndex = state.queueIndex + 1;
      return {
        ...state,
        queueIndex: nextIndex,
        currentItem: state.queue[nextIndex] ?? null,
        sessionMode: state.queue[nextIndex]?.sessionMode ?? "ephemeral",
        status: "loading",
        positionPending: true,
        trackIndex: 0,
        positionSeconds: 0,
        durationSeconds: null,
        error: null,
      };
    }
    case "PREVIOUS": {
      if (state.queueIndex <= 0) {
        return { ...state, positionSeconds: 0 };
      }
      const prevIndex = state.queueIndex - 1;
      return {
        ...state,
        queueIndex: prevIndex,
        currentItem: state.queue[prevIndex] ?? null,
        sessionMode: state.queue[prevIndex]?.sessionMode ?? "ephemeral",
        status: "loading",
        positionPending: true,
        trackIndex: 0,
        positionSeconds: 0,
        durationSeconds: null,
        error: null,
      };
    }
    case "REMOVE_FROM_QUEUE": {
      if (!state.queue[action.index]) return state;
      const queue = state.queue.filter((_, i) => i !== action.index);
      let queueIndex = state.queueIndex;
      if (action.index < state.queueIndex) queueIndex -= 1;
      if (action.index === state.queueIndex) {
        if (!queue.length) return createInitialPlaybackState();
        queueIndex = Math.min(queueIndex, queue.length - 1);
        const currentItem = queue[queueIndex]!;
        return {
          ...state,
          queue,
          queueIndex,
          currentItem,
          sessionMode: currentItem.sessionMode,
          error: null,
          status: "loading",
          positionPending: true,
          trackIndex: 0,
          positionSeconds: 0,
          durationSeconds: null,
        };
      }
      return { ...state, queue, queueIndex };
    }
    case "CLEAR_QUEUE":
    case "STOP_PLAYBACK":
      return createInitialPlaybackState();
    case "SESSION_ENDED":
      return state.currentItem
        ? {
            ...state,
            status: "ended",
            expanded: false,
            sessionMode: state.sessionMode,
          }
        : state;
    case "ENGINE_STATE":
      return {
        ...state,
        status: action.status,
        positionPending: action.status === "loading",
        trackIndex: action.trackIndex ?? state.trackIndex,
        positionSeconds: action.positionSeconds,
        durationSeconds: action.durationSeconds,
        error: action.error,
      };
    case "SET_EXPANDED":
      return { ...state, expanded: action.expanded };
    case "SET_ERROR":
      return { ...state, error: action.error, status: "error" };
    default:
      return state;
  }
}
