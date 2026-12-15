import type { PlaybackSource } from "@shared/playback";

export type EngineStatus =
  "idle" | "loading" | "playing" | "paused" | "ended" | "error";

export interface EngineState {
  trackIndex: number;
  status: EngineStatus;
  positionSeconds: number;
  durationSeconds: number | null;
  error: string | null;
}

export type SourceResolver = (source: PlaybackSource) => Promise<string>;

export interface PlaybackEngine {
  load(
    sources: PlaybackSource[],
    trackIndex?: number,
    resolve?: SourceResolver,
  ): Promise<void>;
  play(): Promise<void>;
  pause(): void;
  seek(positionSeconds: number, trackIndex?: number): void;
  getPosition(): number;
  getDuration(): number;
  setChapterStop?(
    done: ((final: boolean) => void) | null,
    chapters?: PlaybackSource["chapters"],
  ): void;
  setPlaybackRate?(rate: number): void;
  setVolume(volume: number): void;
  getVolume(): number;
  destroy(): void;
  onStateChange(cb: (state: EngineState) => void): () => void;
}

export function createInitialEngineState(): EngineState {
  return {
    trackIndex: 0,
    status: "idle",
    positionSeconds: 0,
    durationSeconds: null,
    error: null,
  };
}
