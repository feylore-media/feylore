import type { DownloadPublic } from "@shared/downloads";
import { createContext, useContext } from "react";
import type { PlaybackManifest } from "@shared/playback";
import type { PlaybackSettings } from "@shared/settings";
import type { RepeatMode } from "../queue";
import type { VideoEngine } from "../engine/VideoEngine";
import type { PlaybackState } from "./playbackReducer";

export interface PlaybackContextValue {
  state: PlaybackState;
  restoreMusic: (
    tracks: PlaybackManifest[],
    index: number,
    expected: PlaybackState["queue"],
  ) => void;
  playDownload: (download: DownloadPublic) => Promise<void>;
  playManifest: (
    manifest: PlaybackManifest,
    options?: { append?: boolean },
  ) => Promise<void>;
  pause: () => void;
  resume: () => void;
  seek: (positionSeconds: number, trackIndex?: number) => void;
  videoEngine: VideoEngine | null;
  playQueueIndex: (index: number) => void;
  next: () => void;
  previous: () => void;
  removeFromQueue: (index: number) => void;
  stopPlayback: () => void;
  replay: () => void;
  retry: () => void;
  setExpanded: (expanded: boolean) => void;
  setVolume: (volume: number) => void;
  volume: number;
  playbackRate: number;
  chapterSleep: boolean;
  sleepUntil: number | null;
  setSleepMinutes: (
    minutes: number,
    chapters?: PlaybackManifest["sources"][number]["chapters"],
  ) => void;
  gapless: boolean;
  toggleGapless: () => void;
  repeat: RepeatMode;
  setRepeat: (mode: RepeatMode) => void;
  shuffle: () => void;
  setSpokenSpeed: (rate: number) => void;
  toggleSilenceSkipping: () => void;
  preferences: PlaybackSettings;
}

export const PlaybackContext = createContext<PlaybackContextValue | null>(null);

export function isPersistentSession(state: PlaybackState): boolean {
  return (
    state.sessionMode === "persistent" &&
    state.currentItem !== null &&
    state.status !== "idle"
  );
}

export function isPlayerVisible(state: PlaybackState): boolean {
  if (!state.currentItem || state.status === "error") return false;
  if (state.sessionMode === "persistent") {
    return state.status !== "idle";
  }
  return state.status !== "idle";
}

export function usePlayback(): PlaybackContextValue {
  const ctx = useContext(PlaybackContext);
  if (!ctx) {
    throw new Error("usePlayback must be used within PlaybackProvider");
  }
  return ctx;
}

export function useOptionalPlayback(): PlaybackContextValue | null {
  return useContext(PlaybackContext);
}

export function isActivePlaybackSubject(
  state: PlaybackState,
  subjectType: string,
  subjectId: string,
): boolean {
  const item = state.currentItem;
  if (!item) return false;
  return (
    item.subject.type === subjectType &&
    item.subject.id === subjectId &&
    isPlayerVisible(state)
  );
}
