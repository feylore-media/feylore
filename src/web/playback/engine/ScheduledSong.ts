import { computeReplayGainLinear, type ReplayGainMode } from "@shared/playback";
import type { PlaybackState } from "../context/playbackReducer";
import type { EngineState, PlaybackEngine } from "./PlaybackEngine";
import { isAuthenticatedFileContentUrl } from "../../lib/urls";

type Song = NonNullable<PlaybackState["currentItem"]>;

/**
 * Bounded gapless decode thresholds: up to 15 minutes (900s), 48 MiB encoded
 * download, and 48 MiB decoded float32 PCM (`samples * channels * 4`) per
 * track, plus a 96 MiB aggregate decoded PCM ceiling across ALL simultaneously
 * retained and in-flight track buffers. Larger/longer tracks or concurrent
 * decodes that would exceed the aggregate budget fall back cleanly to the
 * streaming `<audio>` element.
 */
export const GAPLESS_MAX_DURATION_SECONDS = 900;
export const GAPLESS_MAX_BYTES = 48 * 1024 * 1024;
export const GAPLESS_MAX_DECODED_PCM_BYTES = 48 * 1024 * 1024;
export const GAPLESS_MAX_TOTAL_DECODED_PCM_BYTES = 96 * 1024 * 1024;

let retainedDecodedPcmBytes = 0;
let inFlightDecodedPcmBytes = 0;

export function estimateDecodedPcmBytes(
  buffer: Pick<AudioBuffer, "length" | "numberOfChannels">,
): number {
  return buffer.length * buffer.numberOfChannels * 4;
}

export function getGaplessDecodedPcmUsage(): {
  retainedBytes: number;
  inFlightBytes: number;
  totalBytes: number;
  limitBytes: number;
} {
  return {
    retainedBytes: retainedDecodedPcmBytes,
    inFlightBytes: inFlightDecodedPcmBytes,
    totalBytes: retainedDecodedPcmBytes + inFlightDecodedPcmBytes,
    limitBytes: GAPLESS_MAX_TOTAL_DECODED_PCM_BYTES,
  };
}

function estimateInFlightPcmReservation(durationSeconds: number): number {
  // Conservative stereo 48 kHz float32 estimate, capped at per-track max.
  const est = Math.ceil(durationSeconds * 48_000 * 2 * 4);
  return Math.max(1024, Math.min(GAPLESS_MAX_DECODED_PCM_BYTES, est));
}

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
    source.durationSeconds <= GAPLESS_MAX_DURATION_SECONDS
  );
}

export async function decodeSong(
  context: AudioContext,
  item: Song,
  signal: AbortSignal,
  replayGainMode: ReplayGainMode = "off",
  replayGainPreampDb = 0,
) {
  if (!canSchedule(item) || context.state !== "running") return;
  const durationHint = item.sources[0]?.durationSeconds ?? 0;
  const reservation = estimateInFlightPcmReservation(durationHint);
  if (
    retainedDecodedPcmBytes + inFlightDecodedPcmBytes + reservation >
    GAPLESS_MAX_TOTAL_DECODED_PCM_BYTES
  ) {
    return;
  }
  inFlightDecodedPcmBytes += reservation;
  try {
    const response = await fetch(item.sources[0]!.url, {
      signal: AbortSignal.any([signal, AbortSignal.timeout(20000)]),
      credentials: "same-origin",
      redirect: "error",
    });
    const bytes = Number(response.headers.get("content-length"));
    if (
      response.status !== 200 ||
      !(bytes > 0 && bytes <= GAPLESS_MAX_BYTES) ||
      response.headers.has("content-encoding")
    ) {
      await response.body?.cancel();
      return;
    }
    const encoded = await response.arrayBuffer();
    if (encoded.byteLength !== bytes || signal.aborted) return;
    const buffer = await context.decodeAudioData(encoded);
    const actualPcmBytes = estimateDecodedPcmBytes(buffer);
    if (
      signal.aborted ||
      !buffer.duration ||
      buffer.duration > GAPLESS_MAX_DURATION_SECONDS ||
      buffer.numberOfChannels > 2 ||
      actualPcmBytes > GAPLESS_MAX_DECODED_PCM_BYTES ||
      retainedDecodedPcmBytes +
        (inFlightDecodedPcmBytes - reservation) +
        actualPcmBytes >
        GAPLESS_MAX_TOTAL_DECODED_PCM_BYTES
    )
      return;
    const rgLinear = computeReplayGainLinear(
      item.sources[0]?.replaygain,
      replayGainMode,
      replayGainPreampDb,
    );
    return new ScheduledSong(context, item, buffer, rgLinear, actualPcmBytes);
  } finally {
    inFlightDecodedPcmBytes = Math.max(
      0,
      inFlightDecodedPcmBytes - reservation,
    );
  }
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
  private userVolume = 1;
  private released = false;
  private readonly pcmBytes: number;

  constructor(
    private context: AudioContext,
    readonly item: Song,
    private buffer: AudioBuffer,
    private readonly replayGainMultiplier = 1,
    pcmBytes?: number,
  ) {
    this.pcmBytes = pcmBytes ?? estimateDecodedPcmBytes(buffer);
    retainedDecodedPcmBytes += this.pcmBytes;
    this.output = context.createGain();
    this.output.gain.value = this.userVolume * this.replayGainMultiplier;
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
    return this.userVolume;
  }
  setVolume(value: number) {
    this.userVolume = Math.max(0, Math.min(1, value));
    this.output.gain.value = this.userVolume * this.replayGainMultiplier;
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
    if (!this.released) {
      this.released = true;
      retainedDecodedPcmBytes = Math.max(
        0,
        retainedDecodedPcmBytes - this.pcmBytes,
      );
    }
  }
}
