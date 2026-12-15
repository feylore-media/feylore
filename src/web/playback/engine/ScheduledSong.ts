import type { PlaybackState } from "../context/playbackReducer";
import type { EngineState, PlaybackEngine } from "./PlaybackEngine";
import { isAuthenticatedFileContentUrl } from "../../lib/urls";

type Song = NonNullable<PlaybackState["currentItem"]>;
export function canSchedule(item: Song) {
  const source = item.sources[0];
  return (
    item.subject.type === "track" &&
    item.mediaKind === "audio" &&
    !item.offlineOnly &&
    !item.downloadId &&
    item.sources.length === 1 &&
    !!source &&
    isAuthenticatedFileContentUrl(source.url) &&
    !!source.durationSeconds &&
    source.durationSeconds <= 300
  );
}

// Only two short, single-file tracks are held at once. Unknown sizes, unsupported
// codecs and slow transfers fall back to the regular media element.
export async function decodeSong(
  context: AudioContext,
  item: Song,
  signal: AbortSignal,
) {
  if (!canSchedule(item) || context.state !== "running") return;
  const response = await fetch(item.sources[0]!.url, {
    signal: AbortSignal.any([signal, AbortSignal.timeout(12000)]),
    credentials: "same-origin",
    redirect: "error",
  });
  const bytes = Number(response.headers.get("content-length"));
  if (
    response.status !== 200 ||
    !(bytes > 0 && bytes <= 8 * 1024 * 1024) ||
    response.headers.has("content-encoding")
  ) {
    await response.body?.cancel();
    return;
  }
  const encoded = await response.arrayBuffer();
  if (encoded.byteLength !== bytes || signal.aborted) return;
  const buffer = await context.decodeAudioData(encoded);
  if (
    signal.aborted ||
    !buffer.duration ||
    buffer.duration > 300 ||
    buffer.numberOfChannels > 2
  )
    return;
  return new ScheduledSong(context, item, buffer);
}

export class ScheduledSong implements PlaybackEngine {
  private output: GainNode;
  private source?: AudioBufferSourceNode;
  private start = 0;
  private offset = 0;
  private timer?: ReturnType<typeof setInterval>;
  private next?: ScheduledSong;
  private listener?: (state: EngineState) => void;
  private finished = false;

  constructor(
    private context: AudioContext,
    readonly item: Song,
    private buffer: AudioBuffer,
  ) {
    this.output = context.createGain();
    this.output.connect(context.destination);
  }
  private emit(status: EngineState["status"]) {
    this.listener?.({
      status,
      positionSeconds: this.getPosition(),
      durationSeconds: this.buffer.duration,
      error: null,
      trackIndex: 0,
    });
  }
  onStateChange(callback: (state: EngineState) => void) {
    this.listener = callback;
    return () => {
      this.listener = undefined;
    };
  }
  async load() {
    this.emit(this.source ? "playing" : this.finished ? "ended" : "paused");
  }
  getDuration() {
    return this.buffer.duration;
  }
  getPosition() {
    return Math.min(
      this.getDuration(),
      this.offset +
        (this.source ? Math.max(0, this.context.currentTime - this.start) : 0),
    );
  }
  getVolume() {
    return this.output.gain.value;
  }
  setVolume(value: number) {
    this.output.gain.value = value;
    this.next?.setVolume(value);
  }
  private stop() {
    clearInterval(this.timer);
    if (this.source) {
      this.source.onended = null;
      this.source.stop();
      this.source.disconnect();
      this.source = undefined;
    }
    this.next?.stop();
  }
  private schedule(time: number) {
    const node = this.context.createBufferSource();
    this.start = time;
    this.source = node;
    this.finished = false;
    node.buffer = this.buffer;
    node.connect(this.output);
    node.onended = () => {
      if (node !== this.source) return;
      clearInterval(this.timer);
      this.source = undefined;
      this.finished = true;
      this.offset = this.buffer.duration;
      node.disconnect();
      this.emit("ended");
    };
    node.start(time, this.offset);
    this.scheduleNext();
  }
  private scheduleNext() {
    if (!this.next || !this.source) return;
    const boundary = this.start + this.getDuration() - this.offset;
    if (boundary <= this.context.currentTime) return;
    this.next.setVolume(this.getVolume());
    this.next.schedule(boundary);
  }
  replaceNext(song?: ScheduledSong) {
    this.next?.destroy();
    this.next = song;
    this.scheduleNext();
  }
  takeNext(item: Song | undefined) {
    if (!this.next || this.next.item !== item || !this.next.source) return;
    const result = this.next;
    this.next = undefined;
    return result;
  }
  async play() {
    if (this.finished) return;
    if (this.context.state === "suspended")
      void this.context.resume().catch(() => this.emit("error"));
    if (!this.source) this.schedule(this.context.currentTime);
    clearInterval(this.timer);
    this.timer = setInterval(() => this.emit("playing"), 250);
    this.emit("playing");
  }
  pause() {
    this.offset = this.getPosition();
    this.stop();
    this.emit("paused");
  }
  seek(seconds: number) {
    if (!Number.isFinite(seconds)) return;
    const playing = !!this.source;
    this.stop();
    this.offset = Math.max(0, Math.min(this.buffer.duration, seconds));
    this.finished = false;
    if (playing) void this.play();
    else this.emit("paused");
  }
  destroy() {
    this.stop();
    this.replaceNext();
    this.listener = undefined;
    this.output.disconnect();
  }
}
