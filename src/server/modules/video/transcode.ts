import { spawn, type ChildProcess } from "node:child_process";
import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import type { Database } from "../../db/client.js";
import {
  DEFAULT_VIDEO_TRANSCODE_SETTINGS,
  VIDEO_SETTINGS_KEY,
  videoTranscodeSettingsSchema,
  type VideoDiagnostics,
  type VideoHwAccel,
  type VideoPlaybackMethod,
  type VideoQualityPreset,
  type VideoTranscodeSettings,
} from "../../../shared/video.js";
import {
  ServiceUnavailableError,
  ValidationError,
} from "../../../shared/errors.js";
import { detectFfmpegTools } from "./probe.js";

interface ActiveTranscodeSession {
  sessionId: string;
  userId: string;
  fileId: string;
  method: VideoPlaybackMethod;
  quality: VideoQualityPreset;
  tempDir: string;
  process: ChildProcess;
  startedAt: number;
  lastAccessedAt: number;
}

const QUALITY_SCALE_HEIGHT: Record<VideoQualityPreset, number | null> = {
  original: null,
  "1080p": 1080,
  "720p": 720,
  "480p": 480,
};

const QUALITY_MAXRATE: Record<VideoQualityPreset, string> = {
  original: "12000k",
  "1080p": "8000k",
  "720p": "4000k",
  "480p": "1800k",
};

const MAX_SUBTITLE_VTT_BYTES = 8 * 1024 * 1024;

export function buildFfmpegHlsArgs(input: {
  fullPath: string;
  outDir: string;
  method: "remux" | "audio-transcode" | "transcode";
  quality: VideoQualityPreset;
  hwAccel: VideoHwAccel;
  audioStreamIndex: number | null;
  startSeconds: number;
  toneMapHdr: boolean;
  hasHdr: boolean;
}): string[] {
  const args: string[] = ["-hide_banner", "-loglevel", "error"];
  if (input.startSeconds > 0) {
    args.push("-ss", String(Math.floor(input.startSeconds)));
  }

  if (input.method === "transcode") {
    if (input.hwAccel === "vaapi") {
      args.push("-vaapi_device", "/dev/dri/renderD128");
    } else if (input.hwAccel === "nvenc") {
      args.push("-hwaccel", "cuda");
    } else if (input.hwAccel === "qsv") {
      args.push("-hwaccel", "qsv");
    } else if (input.hwAccel === "videotoolbox") {
      args.push("-hwaccel", "videotoolbox");
    }
  }

  args.push("-i", input.fullPath);
  args.push("-map", "0:v:0");
  if (input.audioStreamIndex !== null) {
    args.push("-map", `0:${input.audioStreamIndex}`);
  } else {
    args.push("-map", "0:a:0?");
  }

  if (input.method === "remux") {
    args.push("-c:v", "copy", "-c:a", "copy");
  } else if (input.method === "audio-transcode") {
    args.push("-c:v", "copy", "-c:a", "aac", "-ac", "2", "-b:a", "192k");
  } else {
    const scaleH = QUALITY_SCALE_HEIGHT[input.quality];
    const filters: string[] = [];
    if (scaleH) {
      filters.push(`scale=-2:'min(${scaleH},ih)'`);
    }
    if (input.hasHdr && input.toneMapHdr) {
      filters.push("format=yuv420p");
    }

    if (input.hwAccel === "nvenc") {
      args.push("-c:v", "h264_nvenc", "-preset", "p4");
    } else if (input.hwAccel === "vaapi") {
      filters.push("format=nv12,hwupload");
      args.push("-c:v", "h264_vaapi");
    } else if (input.hwAccel === "qsv") {
      args.push("-c:v", "h264_qsv");
    } else if (input.hwAccel === "videotoolbox") {
      args.push("-c:v", "h264_videotoolbox");
    } else {
      args.push(
        "-c:v",
        "libx264",
        "-preset",
        "veryfast",
        "-crf",
        "22",
        "-pix_fmt",
        "yuv420p",
      );
    }

    if (filters.length > 0) {
      args.push("-vf", filters.join(","));
    }
    args.push(
      "-maxrate",
      QUALITY_MAXRATE[input.quality],
      "-bufsize",
      QUALITY_MAXRATE[input.quality],
      "-c:a",
      "aac",
      "-ac",
      "2",
      "-b:a",
      "192k",
    );
  }

  args.push(
    "-f",
    "hls",
    "-hls_time",
    "4",
    "-hls_list_size",
    "0",
    "-hls_playlist_type",
    "event",
    "-hls_segment_filename",
    path.join(input.outDir, "seg_%05d.ts"),
    path.join(input.outDir, "index.m3u8"),
  );
  return args;
}

/**
 * Bounded on-demand HLS remux/transcode session manager.
 * Completely independent of permanent media conversion and zero ingestion orchestration.
 */
export class VideoTranscodeService {
  private sessions = new Map<string, ActiveTranscodeSession>();
  private cleanupTimer?: ReturnType<typeof setInterval>;
  private cachedSettings: {
    value: VideoTranscodeSettings;
    expiresAt: number;
  } | null = null;

  constructor(private readonly db: Database) {}

  async getSettings(): Promise<VideoTranscodeSettings> {
    if (this.cachedSettings && Date.now() < this.cachedSettings.expiresAt) {
      return this.cachedSettings.value;
    }
    const row = (
      await this.db.$client.query<{ value: unknown }>(
        "SELECT value FROM system_settings WHERE key = $1",
        [VIDEO_SETTINGS_KEY],
      )
    ).rows[0];
    const parsed = videoTranscodeSettingsSchema.parse(
      row?.value ?? DEFAULT_VIDEO_TRANSCODE_SETTINGS,
    );
    this.cachedSettings = { value: parsed, expiresAt: Date.now() + 15_000 };
    return parsed;
  }

  async updateSettings(
    patch: Partial<VideoTranscodeSettings>,
  ): Promise<VideoTranscodeSettings> {
    const current = await this.getSettings();
    const next = videoTranscodeSettingsSchema.parse({ ...current, ...patch });
    await this.db.$client.query(
      `INSERT INTO system_settings(key, value, updated_at)
       VALUES($1, $2::jsonb, now())
       ON CONFLICT(key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`,
      [VIDEO_SETTINGS_KEY, JSON.stringify(next)],
    );
    this.cachedSettings = { value: next, expiresAt: Date.now() + 15_000 };
    return next;
  }

  private ensureCleanupTimer() {
    if (this.cleanupTimer) return;
    this.cleanupTimer = setInterval(() => {
      void this.reapIdleSessions();
    }, 30_000);
    this.cleanupTimer.unref();
  }

  async reapIdleSessions(): Promise<number> {
    const settings = await this.getSettings().catch(
      () => DEFAULT_VIDEO_TRANSCODE_SETTINGS,
    );
    const cutoff = Date.now() - settings.idleTimeoutSeconds * 1000;
    let reaped = 0;
    for (const [id, session] of this.sessions) {
      if (session.lastAccessedAt < cutoff) {
        await this.stopSession(id);
        reaped++;
      }
    }
    return reaped;
  }

  async startSession(input: {
    userId: string;
    fileId: string;
    fullPath: string;
    method: "remux" | "audio-transcode" | "transcode";
    quality: VideoQualityPreset;
    audioStreamIndex: number | null;
    startSeconds: number;
    hasHdr: boolean;
  }): Promise<{ sessionId: string; playlistUrl: string }> {
    const tools = await detectFfmpegTools();
    if (!tools.ffmpegPath) {
      throw new ServiceUnavailableError(
        "FFmpeg is not available on this server",
      );
    }
    const settings = await this.getSettings();
    if (!settings.enabled) {
      throw new ValidationError(
        "Video transcoding is disabled by administrator",
      );
    }

    await this.reapIdleSessions();

    if (this.sessions.size >= settings.maxConcurrentSessions) {
      throw new ServiceUnavailableError(
        "Maximum concurrent video transcoding sessions reached; try again shortly",
      );
    }
    const userSessions = [...this.sessions.values()].filter(
      (s) => s.userId === input.userId,
    );
    if (userSessions.length >= settings.maxConcurrentPerUser) {
      // Evict the user's oldest session cleanly so seeking or switching videos works smoothly
      userSessions.sort((a, b) => a.lastAccessedAt - b.lastAccessedAt);
      await this.stopSession(userSessions[0]!.sessionId);
    }

    const sessionId = randomUUID();
    const baseDir = path.join(os.tmpdir(), "feylore-video-sessions");
    await fs.mkdir(baseDir, { recursive: true });
    const tempDir = path.join(baseDir, sessionId);
    await fs.mkdir(tempDir, { recursive: true });

    const args = buildFfmpegHlsArgs({
      fullPath: input.fullPath,
      outDir: tempDir,
      method: input.method,
      quality: input.quality,
      hwAccel: settings.hwAccel,
      audioStreamIndex: input.audioStreamIndex,
      startSeconds: input.startSeconds,
      toneMapHdr: settings.toneMapHdr,
      hasHdr: input.hasHdr,
    });

    const child = spawn(tools.ffmpegPath, args, {
      stdio: ["ignore", "ignore", "pipe"],
      windowsHide: true,
    });

    const now = Date.now();
    const session: ActiveTranscodeSession = {
      sessionId,
      userId: input.userId,
      fileId: input.fileId,
      method: input.method,
      quality: input.quality,
      tempDir,
      process: child,
      startedAt: now,
      lastAccessedAt: now,
    };
    this.sessions.set(sessionId, session);
    this.ensureCleanupTimer();

    // Wait briefly for initial index.m3u8 creation
    const playlistPath = path.join(tempDir, "index.m3u8");
    const deadline = Date.now() + 10_000;
    while (Date.now() < deadline) {
      try {
        const stat = await fs.stat(playlistPath);
        if (stat.size > 0) break;
      } catch {
        if (child.exitCode !== null) {
          await this.stopSession(sessionId);
          throw new ServiceUnavailableError(
            "Video transcode failed to initialize",
          );
        }
      }
      await delay(100);
    }

    return {
      sessionId,
      playlistUrl: `/api/v1/video/sessions/${sessionId}/index.m3u8`,
    };
  }

  getSessionForUser(
    sessionId: string,
    userId: string,
  ): ActiveTranscodeSession | null {
    const session = this.sessions.get(sessionId);
    if (!session || session.userId !== userId) return null;
    session.lastAccessedAt = Date.now();
    return session;
  }

  async stopSession(sessionId: string): Promise<void> {
    const session = this.sessions.get(sessionId);
    if (!session) return;
    this.sessions.delete(sessionId);
    try {
      if (session.process.exitCode === null) {
        session.process.kill("SIGTERM");
      }
    } catch {
      // ignore
    }
    await fs
      .rm(session.tempDir, { recursive: true, force: true })
      .catch(() => {});
  }

  async stopAll(): Promise<void> {
    if (this.cleanupTimer) {
      clearInterval(this.cleanupTimer);
      this.cleanupTimer = undefined;
    }
    await Promise.all(
      [...this.sessions.keys()].map((id) => this.stopSession(id)),
    );
  }

  /** Extract an embedded text subtitle stream directly to WebVTT without writing temp files. */
  async extractSubtitleVtt(
    fullPath: string,
    streamIndex: number,
    signal?: AbortSignal,
  ): Promise<string> {
    const tools = await detectFfmpegTools();
    if (!tools.ffmpegPath) {
      throw new ServiceUnavailableError(
        "FFmpeg is required to extract embedded subtitles",
      );
    }
    return new Promise<string>((resolve, reject) => {
      const child = spawn(
        tools.ffmpegPath!,
        [
          "-hide_banner",
          "-loglevel",
          "error",
          "-i",
          fullPath,
          "-map",
          `0:${streamIndex}`,
          "-f",
          "webvtt",
          "pipe:1",
        ],
        { stdio: ["ignore", "pipe", "pipe"], signal, windowsHide: true },
      );
      const chunks: Buffer[] = [];
      let total = 0;
      let settled = false;

      const timer = setTimeout(() => {
        if (!settled) {
          settled = true;
          child.kill("SIGTERM");
          reject(new ServiceUnavailableError("Subtitle extraction timed out"));
        }
      }, 20_000);

      child.stdout.on("data", (chunk: Buffer) => {
        total += chunk.length;
        if (total > MAX_SUBTITLE_VTT_BYTES) {
          if (!settled) {
            settled = true;
            clearTimeout(timer);
            child.kill("SIGTERM");
            reject(
              new ValidationError("Extracted subtitle exceeds size limit"),
            );
          }
          return;
        }
        chunks.push(chunk);
      });

      child.on("error", (err) => {
        if (!settled) {
          settled = true;
          clearTimeout(timer);
          reject(err);
        }
      });

      child.on("close", (code) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        if (code !== 0) {
          reject(
            new ValidationError("Could not extract subtitle stream as WebVTT"),
          );
          return;
        }
        resolve(Buffer.concat(chunks).toString("utf8"));
      });
    });
  }

  async getDiagnostics(): Promise<VideoDiagnostics> {
    const [tools, settings] = await Promise.all([
      detectFfmpegTools(),
      this.getSettings(),
    ]);
    return {
      ffmpegAvailable: tools.ffmpegAvailable,
      ffprobeAvailable: tools.ffprobeAvailable,
      ffmpegPath: tools.ffmpegPath,
      ffprobePath: tools.ffprobePath,
      activeSessions: [...this.sessions.values()].map((s) => ({
        sessionId: s.sessionId,
        fileId: s.fileId,
        method: s.method,
        quality: s.quality,
        startedAt: new Date(s.startedAt).toISOString(),
        lastAccessedAt: new Date(s.lastAccessedAt).toISOString(),
      })),
      settings,
    };
  }
}
