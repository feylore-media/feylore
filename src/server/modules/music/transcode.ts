import { spawn, type ChildProcess } from "node:child_process";
import type { Readable } from "node:stream";
import { detectFfmpegTools } from "../video/probe.js";

export const TRANSCODE_AUDIO_FORMATS = ["opus", "mp3", "aac"] as const;
export type TranscodeAudioFormat = (typeof TRANSCODE_AUDIO_FORMATS)[number];

export interface AudioTranscodeHandle {
  stream: Readable;
  contentType: string;
  cancel: () => void;
}

const FORMAT_PROFILES: Record<
  TranscodeAudioFormat,
  { codec: string; muxer: string; contentType: string; defaultKbps: number }
> = {
  opus: {
    codec: "libopus",
    muxer: "ogg",
    contentType: "audio/ogg; codecs=opus",
    defaultKbps: 160,
  },
  mp3: {
    codec: "libmp3lame",
    muxer: "mp3",
    contentType: "audio/mpeg",
    defaultKbps: 192,
  },
  aac: {
    codec: "aac",
    muxer: "adts",
    contentType: "audio/aac",
    defaultKbps: 192,
  },
};

const MAX_CONCURRENT_AUDIO_TRANSCODES = 6;
let activeTranscodes = 0;

export function getActiveAudioTranscodeCount(): number {
  return activeTranscodes;
}

/**
 * Starts a bounded, on-demand FFmpeg audio transcode stream without modifying
 * the source audio file. Returns null if FFmpeg is unavailable or concurrency
 * cap is reached so callers can fall back gracefully to direct streaming.
 */
export async function startAudioTranscodeStream(input: {
  sourcePath: string;
  format: TranscodeAudioFormat;
  bitrateKbps?: number;
  startSeconds?: number;
}): Promise<AudioTranscodeHandle | null> {
  if (activeTranscodes >= MAX_CONCURRENT_AUDIO_TRANSCODES) return null;
  const avail = await detectFfmpegTools();
  if (!avail.ffmpegAvailable || !avail.ffmpegPath) return null;

  const profile = FORMAT_PROFILES[input.format];
  const bitrate = Math.min(
    320,
    Math.max(64, Math.round(input.bitrateKbps ?? profile.defaultKbps)),
  );

  const args: string[] = ["-hide_banner", "-loglevel", "error"];
  if (input.startSeconds && input.startSeconds > 0) {
    args.push("-ss", String(input.startSeconds));
  }
  args.push(
    "-i",
    input.sourcePath,
    "-vn",
    "-c:a",
    profile.codec,
    "-b:a",
    `${bitrate}k`,
    "-f",
    profile.muxer,
    "pipe:1",
  );

  activeTranscodes += 1;
  let released = false;
  const release = () => {
    if (!released) {
      released = true;
      activeTranscodes = Math.max(0, activeTranscodes - 1);
    }
  };

  const child: ChildProcess = spawn(avail.ffmpegPath, args, {
    stdio: ["ignore", "pipe", "pipe"],
  });
  child.once("exit", release);
  child.once("error", release);

  const cancel = () => {
    release();
    if (!child.killed) {
      child.kill("SIGTERM");
    }
  };

  return {
    stream: child.stdout!,
    contentType: profile.contentType,
    cancel,
  };
}
