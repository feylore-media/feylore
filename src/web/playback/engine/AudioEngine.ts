import type { PlaybackSource } from "@shared/playback";
import { readStoredVolume } from "../volume";
import { toAbsoluteApiUrl } from "../../lib/urls";
import {
  createInitialEngineState,
  type EngineState,
  type PlaybackEngine,
  type SourceResolver,
} from "./PlaybackEngine";

type AudioFactory = () => HTMLAudioElement;

const defaultAudioFactory: AudioFactory = () => new Audio();

export class AudioEngine implements PlaybackEngine {
  private audio: HTMLAudioElement | null = null;
  private sources: PlaybackSource[] = [];
  private sourceIndex = 0;
  private resolve?: SourceResolver;
  private generation = 0;
  private pending: { seconds: number; autoplay: boolean } | null = null;

  private state: EngineState = createInitialEngineState();
  private chapterStop: {
    seconds: number;
    done: (final: boolean) => void;
  } | null = null;
  setChapterStop(
    done: ((final: boolean) => void) | null,
    chapters?: PlaybackSource["chapters"],
  ) {
    this.chapterStop = null;
    if (!done) return;
    const now = this.getPosition();
    const source = this.currentSource();
    const times = (chapters ?? source?.chapters ?? [])
      .flatMap((c) => [c.startSeconds, c.endSeconds])
      .filter(
        (n): n is number =>
          n !== undefined &&
          n > now &&
          (!source?.durationSeconds || n < source.durationSeconds),
      );
    this.chapterStop = { seconds: Math.min(...times), done };
  }
  private finishChapter(final = false) {
    const stop = this.chapterStop;
    this.chapterStop = null;
    stop?.done(final);
    return stop !== null;
  }
  private rate = 1;
  private volume = readStoredVolume();
  private silenceSkipping = false;
  private silenceCtx: AudioContext | null = null;
  private silenceAnalyser: AnalyserNode | null = null;
  private silenceTimer: ReturnType<typeof setInterval> | null = null;
  private silenceScratch: Float32Array<ArrayBuffer> | null = null;
  private silentFrames = 0;
  private listeners = new Set<(state: EngineState) => void>();
  private boundHandlers: {
    timeupdate: () => void;
    ended: () => void;
    error: () => void;
    loadedmetadata: () => void;
    canplay: () => void;
    play: () => void;
    pause: () => void;
  } | null = null;

  constructor(
    private readonly createAudio: AudioFactory = defaultAudioFactory,
  ) {}

  private emit(partial: Partial<EngineState>) {
    this.state = { ...this.state, ...partial, trackIndex: this.sourceIndex };
    for (const listener of this.listeners) {
      listener(this.state);
    }
  }

  onStateChange(cb: (state: EngineState) => void): () => void {
    this.listeners.add(cb);
    cb(this.state);
    return () => {
      this.listeners.delete(cb);
    };
  }

  private teardownSilenceMonitor() {
    if (this.silenceTimer) {
      clearInterval(this.silenceTimer);
      this.silenceTimer = null;
    }
    this.silentFrames = 0;
    this.silenceAnalyser = null;
    this.silenceScratch = null;
    if (this.silenceCtx) {
      void this.silenceCtx.close().catch(() => {});
      this.silenceCtx = null;
    }
  }

  /**
   * Bounded streaming silence skipping using a live MediaElementAudioSourceNode
   * + 2048-sample AnalyserNode (~8 KB scratch buffer, never decoding the full
   * audio file into memory). Gracefully falls back to normal playback when
   * Web Audio or CORS is unavailable.
   */
  setSilenceSkipping(enabled: boolean) {
    this.silenceSkipping = enabled;
    if (!enabled) {
      this.teardownSilenceMonitor();
      if (this.audio) this.audio.playbackRate = this.rate;
      return;
    }
    this.startSilenceMonitorIfPossible();
  }

  private startSilenceMonitorIfPossible() {
    if (
      !this.silenceSkipping ||
      !this.audio ||
      this.silenceTimer ||
      typeof AudioContext === "undefined"
    ) {
      return;
    }
    try {
      const ctx = new AudioContext();
      const source = ctx.createMediaElementSource(this.audio);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 2048;
      source.connect(analyser);
      analyser.connect(ctx.destination);
      const buf = new Float32Array(new ArrayBuffer(analyser.fftSize * 4));
      this.silenceCtx = ctx;
      this.silenceAnalyser = analyser;
      this.silenceScratch = buf;
      this.silenceTimer = setInterval(() => {
        if (
          !this.audio ||
          this.audio.paused ||
          !this.silenceAnalyser ||
          !this.silenceScratch
        ) {
          return;
        }
        this.silenceAnalyser.getFloatTimeDomainData(this.silenceScratch);
        let sumSq = 0;
        for (let i = 0; i < this.silenceScratch.length; i++) {
          const s = this.silenceScratch[i]!;
          sumSq += s * s;
        }
        const rms = Math.sqrt(sumSq / this.silenceScratch.length);
        if (rms < 0.008) {
          this.silentFrames++;
          if (this.silentFrames >= 3) {
            const boosted = Math.min(
              3,
              Math.round(this.rate * 1.65 * 100) / 100,
            );
            if (Math.abs(this.audio.playbackRate - boosted) > 0.01) {
              this.audio.playbackRate = boosted;
            }
          }
        } else {
          this.silentFrames = 0;
          if (Math.abs(this.audio.playbackRate - this.rate) > 0.01) {
            this.audio.playbackRate = this.rate;
          }
        }
      }, 90);
    } catch {
      // Graceful fallback: continue normal streaming playback
      this.teardownSilenceMonitor();
    }
  }

  private detachAudio() {
    this.teardownSilenceMonitor();
    if (!this.audio || !this.boundHandlers) return;
    this.audio.removeEventListener("timeupdate", this.boundHandlers.timeupdate);
    this.audio.removeEventListener("ended", this.boundHandlers.ended);
    this.audio.removeEventListener("error", this.boundHandlers.error);
    this.audio.removeEventListener(
      "loadedmetadata",
      this.boundHandlers.loadedmetadata,
    );
    this.audio.removeEventListener("canplay", this.boundHandlers.canplay);
    this.audio.removeEventListener("play", this.boundHandlers.play);
    this.audio.removeEventListener("pause", this.boundHandlers.pause);
    this.audio.pause();

    this.audio.removeAttribute("src");
    this.audio.load();
    this.audio = null;
    this.boundHandlers = null;
  }

  private attachAudio() {
    this.detachAudio();
    this.audio = this.createAudio();
    this.audio.volume = this.volume;
    this.setPlaybackRate(this.rate);
    this.boundHandlers = {
      timeupdate: () => {
        if (this.pending) return;
        if (!this.audio) return;
        if (
          this.chapterStop &&
          this.audio.currentTime >= this.chapterStop.seconds
        ) {
          const seconds = this.chapterStop.seconds;
          this.finishChapter();
          this.pause();
          this.audio.currentTime = seconds;
        }
        this.emit({
          positionSeconds: this.audio.currentTime,
          durationSeconds: Number.isFinite(this.audio.duration)
            ? this.audio.duration
            : this.state.durationSeconds,
        });
      },
      ended: () => {
        const stop = this.finishChapter(
          this.sourceIndex === this.sources.length - 1,
        );
        if (this.sourceIndex < this.sources.length - 1) {
          this.sourceIndex += 1;
          void this.loadCurrentSource(!stop);
          return;
        }
        this.emit({ status: "ended" });
      },
      error: () => {
        this.emit({
          status: "error",
          error: "Playback failed",
        });
      },
      loadedmetadata: () => {
        if (!this.audio) return;
        this.emit({
          durationSeconds: Number.isFinite(this.audio.duration)
            ? this.audio.duration
            : this.state.durationSeconds,
        });
      },
      canplay: () => {
        if (!this.pending && this.state.status === "loading") {
          this.emit({ status: "paused" });
        }
      },
      play: () => {
        if (this.pending) return;
        if (this.state.status !== "playing") {
          this.emit({ status: "playing", error: null });
        }
      },
      pause: () => {
        if (this.state.status === "playing") {
          this.emit({ status: "paused" });
        }
      },
    };

    this.audio.addEventListener("timeupdate", this.boundHandlers.timeupdate);
    this.audio.addEventListener("ended", this.boundHandlers.ended);
    this.audio.addEventListener("error", this.boundHandlers.error);
    this.audio.addEventListener(
      "loadedmetadata",
      this.boundHandlers.loadedmetadata,
    );
    this.audio.addEventListener("canplay", this.boundHandlers.canplay);
    this.audio.addEventListener("play", this.boundHandlers.play);
    this.audio.addEventListener("pause", this.boundHandlers.pause);
  }

  private currentSource(): PlaybackSource | null {
    return this.sources[this.sourceIndex] ?? null;
  }

  private async loadCurrentSource(autoplay = false, seconds = 0) {
    const generation = ++this.generation;
    this.pending = null;
    const source = this.currentSource();
    if (!source) {
      this.emit({
        status: "error",
        error: "No playback source",
      });
      return;
    }

    if (!this.audio) {
      this.attachAudio();
    }
    if (!this.audio) return;

    this.emit({
      status: "loading",
      positionSeconds: 0,
      durationSeconds: source.durationSeconds ?? null,
      error: null,
    });

    try {
      if (this.resolve) {
        this.pending = { autoplay, seconds };
        this.audio.pause();
      }
      const mediaUrl = this.resolve
        ? await this.resolve(source)
        : toAbsoluteApiUrl(source.url);
      if (generation !== this.generation || !this.audio) return;
      if (
        this.audio.getAttribute?.("src") === mediaUrl &&
        this.audio.readyState > 0 &&
        !this.audio.error &&
        this.audio.currentTime === 0
      ) {
        this.boundHandlers?.loadedmetadata();
        if (this.audio.readyState >= 3) this.boundHandlers?.canplay();
      } else {
        this.audio.src = mediaUrl;
        this.audio.load();
      }
      if (generation !== this.generation) return;
      if (this.pending) {
        const intent = this.pending;
        this.pending = null;
        autoplay = intent.autoplay;
        if (intent.seconds > 0) this.seek(intent.seconds);
        if (!autoplay) this.emit({ status: "paused" });
      }
    } catch (err) {
      if (generation !== this.generation) return;
      this.pending = null;
      this.emit({
        status: "error",
        error: err instanceof Error ? err.message : "Playback failed",
      });
      return;
    }

    if (autoplay) {
      await this.play();
    }
  }

  async load(
    sources: PlaybackSource[],
    trackIndex = 0,
    resolve?: SourceResolver,
  ): Promise<void> {
    this.chapterStop = null;
    this.resolve = resolve;
    this.sources = sources;
    this.sourceIndex = sources[trackIndex] ? trackIndex : 0;
    this.emit({
      ...createInitialEngineState(),
      status: "loading",
    });
    await this.loadCurrentSource(false);
  }

  async play(): Promise<void> {
    if (this.pending) {
      this.pending.autoplay = true;
      return;
    }
    if (!this.audio && this.sources.length > 0) {
      await this.loadCurrentSource(false);
    }
    if (!this.audio) return;
    const element = this.audio;
    const index = this.sourceIndex;
    try {
      await element.play();
      if (
        element !== this.audio ||
        index !== this.sourceIndex ||
        element.paused
      )
        return;
      this.emit({ status: "playing", error: null });
    } catch (err) {
      if (
        element !== this.audio ||
        index !== this.sourceIndex ||
        (err instanceof Error && err.name === "AbortError")
      )
        return;
      this.emit({
        status: "error",
        error: "Playback was blocked",
      });
    }
  }

  pause(): void {
    if (this.pending) {
      this.pending.autoplay = false;
      return;
    }
    if (!this.audio) return;
    this.audio.pause();
    this.emit({ status: "paused" });
  }

  seek(positionSeconds: number, trackIndex = this.sourceIndex): void {
    if (!this.sources[trackIndex] || !Number.isFinite(positionSeconds)) return;
    if (
      this.chapterStop &&
      (trackIndex !== this.sourceIndex ||
        positionSeconds >= this.chapterStop.seconds)
    )
      this.finishChapter();
    if (trackIndex !== this.sourceIndex) {
      const autoplay =
        this.pending?.autoplay ?? this.state.status === "playing";
      this.sourceIndex = trackIndex;
      void this.loadCurrentSource(autoplay, positionSeconds);
      if (this.resolve) return;
    }
    if (this.pending) {
      this.pending.seconds = positionSeconds;
      return;
    }
    if (!this.audio) return;
    const duration = this.getDuration();
    const clamped =
      duration > 0
        ? Math.min(Math.max(positionSeconds, 0), duration)
        : Math.max(positionSeconds, 0);
    this.audio.currentTime = clamped;
    this.emit({ positionSeconds: clamped });
  }

  getPosition(): number {
    return this.audio?.currentTime ?? this.state.positionSeconds;
  }

  getDuration(): number {
    const fromAudio = this.audio?.duration;
    if (fromAudio && Number.isFinite(fromAudio)) return fromAudio;
    const fromSource = this.currentSource()?.durationSeconds;
    if (fromSource) return fromSource;
    return this.state.durationSeconds ?? 0;
  }

  setPlaybackRate(rate: number) {
    if (!Number.isFinite(rate) || rate < 0.5 || rate > 3) return;
    this.rate = rate;
    if (this.audio) {
      this.audio.defaultPlaybackRate = rate;
      this.audio.playbackRate = rate;
    }
  }

  setVolume(volume: number): void {
    this.volume = Math.min(1, Math.max(0, volume));
    if (this.audio) {
      this.audio.volume = this.volume;
    }
  }

  getVolume(): number {
    return this.volume;
  }

  destroy(): void {
    this.chapterStop = null;
    this.generation++;
    this.pending = null;
    this.resolve = undefined;
    this.detachAudio();

    this.sources = [];
    this.sourceIndex = 0;
    this.listeners.clear();
    this.state = createInitialEngineState();
  }
}

export function createAudioEngine(
  createAudio: AudioFactory = defaultAudioFactory,
): PlaybackEngine {
  return new AudioEngine(createAudio);
}
