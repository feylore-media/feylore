import type { PlaybackSource } from "@shared/playback";
import type Hls from "hls.js";
import { readStoredVolume } from "../volume";
import { toAbsoluteApiUrl } from "../../lib/urls";
import {
  createInitialEngineState,
  type EngineState,
  type PlaybackEngine,
  type SourceResolver,
} from "./PlaybackEngine";

type VideoFactory = () => HTMLVideoElement;

const defaultVideoFactory: VideoFactory = () => document.createElement("video");

export class VideoEngine implements PlaybackEngine {
  private video: HTMLVideoElement | null = null;
  private hls: Hls | null = null;
  private sources: PlaybackSource[] = [];
  private sourceIndex = 0;
  private resolve?: SourceResolver;
  private generation = 0;
  private pending: { seconds: number; autoplay: boolean } | null = null;
  private state: EngineState = createInitialEngineState();
  private volume = readStoredVolume();
  private muted = false;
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
    private readonly createVideo: VideoFactory = defaultVideoFactory,
  ) {}

  /** Mount the video element into a container for display. */
  attachTo(container: HTMLElement) {
    if (!this.video) {
      this.attachVideo();
    }
    if (this.video && this.video.parentElement !== container) {
      container.replaceChildren(this.video);
    }
  }

  getMediaElement(): HTMLVideoElement | null {
    return this.video;
  }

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

  private destroyHls() {
    if (!this.hls) return;
    const old = this.hls;
    this.hls = null;
    old.destroy();
  }

  private detachVideo() {
    this.destroyHls();
    if (!this.video || !this.boundHandlers) return;
    this.video.removeEventListener("timeupdate", this.boundHandlers.timeupdate);
    this.video.removeEventListener("ended", this.boundHandlers.ended);
    this.video.removeEventListener("error", this.boundHandlers.error);
    this.video.removeEventListener(
      "loadedmetadata",
      this.boundHandlers.loadedmetadata,
    );
    this.video.removeEventListener("canplay", this.boundHandlers.canplay);
    this.video.removeEventListener("play", this.boundHandlers.play);
    this.video.removeEventListener("pause", this.boundHandlers.pause);
    this.video.pause();
    this.video.removeAttribute("src");
    this.video.load();
    this.video.remove();
    this.video = null;
    this.boundHandlers = null;
  }

  private attachVideo() {
    this.detachVideo();
    this.video = this.createVideo();
    this.video.playsInline = true;
    this.video.preload = "metadata";
    this.video.volume = this.volume;
    this.video.muted = this.muted;

    this.boundHandlers = {
      timeupdate: () => {
        if (this.pending) return;
        if (!this.video) return;
        this.emit({
          positionSeconds: this.video.currentTime,
          durationSeconds: Number.isFinite(this.video.duration)
            ? this.video.duration
            : this.state.durationSeconds,
        });
      },
      ended: () => {
        if (this.sourceIndex < this.sources.length - 1) {
          this.sourceIndex += 1;
          void this.loadCurrentSource(true);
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
        if (!this.video) return;
        this.emit({
          durationSeconds: Number.isFinite(this.video.duration)
            ? this.video.duration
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

    this.video.addEventListener("timeupdate", this.boundHandlers.timeupdate);
    this.video.addEventListener("ended", this.boundHandlers.ended);
    this.video.addEventListener("error", this.boundHandlers.error);
    this.video.addEventListener(
      "loadedmetadata",
      this.boundHandlers.loadedmetadata,
    );
    this.video.addEventListener("canplay", this.boundHandlers.canplay);
    this.video.addEventListener("play", this.boundHandlers.play);
    this.video.addEventListener("pause", this.boundHandlers.pause);
  }

  private currentSource(): PlaybackSource | null {
    return this.sources[this.sourceIndex] ?? null;
  }

  private resolveSourceUrl(source: PlaybackSource): string {
    if (source.url.startsWith("http://") || source.url.startsWith("https://")) {
      return source.url;
    }
    return toAbsoluteApiUrl(source.url);
  }

  private isHlsSource(source: PlaybackSource, mediaUrl: string): boolean {
    if (source.mimeType === "application/vnd.apple.mpegurl") return true;
    return mediaUrl.includes(".m3u8");
  }

  private async attachMediaSource(
    mediaUrl: string,
    source: PlaybackSource,
    generation: number,
  ) {
    const video = this.video;
    if (!video) return;

    if (!this.isHlsSource(source, mediaUrl)) {
      this.destroyHls();
      video.src = mediaUrl;
      video.load();
      return;
    }

    if (video.canPlayType("application/vnd.apple.mpegurl")) {
      this.destroyHls();
      video.src = mediaUrl;
      video.load();
      return;
    }

    const { default: HlsPlayer } = await import("hls.js");
    if (this.video !== video || this.generation !== generation) return;
    if (!HlsPlayer.isSupported()) {
      throw new Error("HLS playback is not supported in this browser");
    }

    this.destroyHls();
    video.removeAttribute("src");
    video.load();
    const hls = new HlsPlayer();
    this.hls = hls;
    let networkRetries = 0;
    let recoveredMedia = false;
    hls.on(HlsPlayer.Events.ERROR, (_, event) => {
      if (this.hls !== hls || !event.fatal) return;
      if (
        event.type === HlsPlayer.ErrorTypes.NETWORK_ERROR &&
        networkRetries < 2
      ) {
        const delay = 1000 * 2 ** networkRetries++;
        setTimeout(() => {
          if (this.hls !== hls) return;
          if (
            event.details === HlsPlayer.ErrorDetails.MANIFEST_LOAD_ERROR ||
            event.details === HlsPlayer.ErrorDetails.MANIFEST_LOAD_TIMEOUT
          )
            hls.loadSource(mediaUrl);
          else hls.startLoad();
        }, delay);
      } else if (
        event.type === HlsPlayer.ErrorTypes.MEDIA_ERROR &&
        !recoveredMedia
      ) {
        recoveredMedia = true;
        hls.recoverMediaError();
      } else {
        this.destroyHls();
        this.emit({ status: "error", error: "Playback failed" });
      }
    });
    hls.loadSource(mediaUrl);
    hls.attachMedia(video);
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

    if (!this.video) {
      this.attachVideo();
    }
    if (!this.video) return;

    this.emit({
      status: "loading",
      positionSeconds: 0,
      durationSeconds: source.durationSeconds ?? null,
      error: null,
    });

    try {
      if (this.resolve) {
        this.pending = { autoplay, seconds };
        this.video.pause();
      }
      const mediaUrl = this.resolve
        ? await this.resolve(source)
        : this.resolveSourceUrl(source);
      if (generation !== this.generation || !this.video) return;
      await this.attachMediaSource(mediaUrl, source, generation);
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
    if (!this.video && this.sources.length > 0) {
      await this.loadCurrentSource(false);
    }
    if (!this.video) return;
    const element = this.video;
    const index = this.sourceIndex;
    try {
      await element.play();
      if (
        element !== this.video ||
        index !== this.sourceIndex ||
        element.paused
      )
        return;
      this.emit({ status: "playing", error: null });
    } catch (err) {
      if (
        element !== this.video ||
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
    if (!this.video) return;
    this.video.pause();
    this.emit({ status: "paused" });
  }

  seek(positionSeconds: number, trackIndex = this.sourceIndex): void {
    if (!this.sources[trackIndex] || !Number.isFinite(positionSeconds)) return;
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
    if (!this.video) return;
    const duration = this.getDuration();
    const clamped =
      duration > 0
        ? Math.min(Math.max(positionSeconds, 0), duration)
        : Math.max(positionSeconds, 0);
    this.video.currentTime = clamped;
    this.emit({ positionSeconds: clamped });
  }

  getPosition(): number {
    return this.video?.currentTime ?? this.state.positionSeconds;
  }

  getDuration(): number {
    const fromVideo = this.video?.duration;
    if (fromVideo && Number.isFinite(fromVideo)) return fromVideo;
    const fromSource = this.currentSource()?.durationSeconds;
    if (fromSource) return fromSource;
    return this.state.durationSeconds ?? 0;
  }

  setVolume(volume: number): void {
    this.volume = Math.min(1, Math.max(0, volume));
    if (this.video) {
      this.video.volume = this.volume;
      if (this.volume > 0) {
        this.muted = false;
        this.video.muted = false;
      }
    }
  }

  getVolume(): number {
    return this.volume;
  }

  setMuted(muted: boolean): void {
    this.muted = muted;
    if (this.video) {
      this.video.muted = muted;
    }
  }

  isMuted(): boolean {
    return this.muted;
  }

  destroy(): void {
    this.generation++;
    this.pending = null;
    this.resolve = undefined;
    this.destroyHls();
    this.detachVideo();
    this.sources = [];
    this.sourceIndex = 0;
    this.listeners.clear();
    this.state = createInitialEngineState();
  }
}

export function createVideoEngine(
  createVideo: VideoFactory = defaultVideoFactory,
): PlaybackEngine {
  return new VideoEngine(createVideo);
}
