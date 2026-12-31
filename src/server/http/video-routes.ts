import fs from "node:fs/promises";
import path from "node:path";
import type { FastifyInstance } from "fastify";
import { eq } from "drizzle-orm";
import { z } from "zod";
import type { AppContext } from "../context.js";
import * as schema from "../db/schema.js";
import { requireAuth } from "./auth-hooks.js";
import { PERMISSIONS } from "../../shared/permissions.js";
import {
  videoPlaybackPlanRequestSchema,
  videoTechnicalProfileSchema,
  videoTranscodeSettingsSchema,
  type VideoPlaybackPlan,
  type VideoTechnicalProfile,
} from "../../shared/video.js";
import { NotFoundError, ValidationError } from "../../shared/errors.js";
import { generateId } from "../security/crypto.js";
import { detectFfmpegTools, probeVideoFile } from "../modules/video/probe.js";
import { negotiateVideoPlayback } from "../modules/video/compatibility.js";

const SEGMENT_FILENAME_RE = /^seg_\d{5}\.ts$/;

export async function registerVideoRoutes(
  app: FastifyInstance,
  ctx: AppContext,
) {
  async function resolveAuthorizedVideoFile(
    fileId: string,
    user: ReturnType<typeof requireAuth>,
  ) {
    ctx.authz.require(user, PERMISSIONS.FILES_READ);
    await ctx.files.requireLibraryAccess(user.id, fileId);
    const file = await ctx.files.getFile(fileId);
    const adapter = ctx.files.getStorageService().get(file.storageLocationId);
    const fullPath = await adapter.resolve(file.relativePath);
    return { file, fullPath };
  }

  async function loadOrProbeProfile(
    fileId: string,
    fullPath: string,
    signal?: AbortSignal,
  ): Promise<VideoTechnicalProfile> {
    const existing = await ctx.db.query.fileTechnicalMetadata.findFirst({
      where: eq(schema.fileTechnicalMetadata.fileId, fileId),
    });
    const parsedCached = existing?.payload?.videoProfile
      ? videoTechnicalProfileSchema.safeParse(existing.payload.videoProfile)
      : null;
    if (parsedCached?.success) {
      return parsedCached.data;
    }
    const profile = await probeVideoFile(fullPath, { signal });
    if (existing) {
      await ctx.db
        .update(schema.fileTechnicalMetadata)
        .set({
          extractor: `video.probe.${profile.probedBy}`,
          payload: {
            ...existing.payload,
            durationSeconds: profile.durationSeconds,
            videoProfile: profile,
          },
          extractedAt: new Date(),
        })
        .where(eq(schema.fileTechnicalMetadata.id, existing.id));
    } else {
      await ctx.db.insert(schema.fileTechnicalMetadata).values({
        id: generateId(),
        fileId,
        extractor: `video.probe.${profile.probedBy}`,
        payload: {
          durationSeconds: profile.durationSeconds,
          videoProfile: profile,
        },
      });
    }
    return profile;
  }

  // Playback negotiation + optional HLS remux/transcode session start
  app.post("/api/v1/video/playback-plan", async (request) => {
    const user = requireAuth(request);
    const body = videoPlaybackPlanRequestSchema.parse(request.body);
    const { fullPath } = await resolveAuthorizedVideoFile(body.fileId, user);
    const [profile, tools, settings] = await Promise.all([
      loadOrProbeProfile(body.fileId, fullPath),
      detectFfmpegTools(),
      ctx.videoTranscode.getSettings(),
    ]);

    const negotiated = negotiateVideoPlayback({
      profile,
      capabilities: body.capabilities,
      quality: body.quality,
      audioStreamIndex: body.audioStreamIndex,
      subtitleStreamIndex: body.subtitleStreamIndex,
      ffmpegAvailable: tools.ffmpegAvailable,
      settings,
    });

    let sessionId: string | null = null;
    let hlsPlaylistUrl: string | null = null;

    if (
      body.startSession &&
      (negotiated.method === "remux" ||
        negotiated.method === "audio-transcode" ||
        negotiated.method === "transcode")
    ) {
      const started = await ctx.videoTranscode.startSession({
        userId: user.id,
        fileId: body.fileId,
        fullPath,
        method: negotiated.method,
        quality: body.quality,
        audioStreamIndex: negotiated.selectedAudioIndex,
        startSeconds: body.startSeconds,
        hasHdr: profile.hasHdr,
      });
      sessionId = started.sessionId;
      hlsPlaylistUrl = started.playlistUrl;
    }

    const plan: VideoPlaybackPlan = {
      fileId: body.fileId,
      method: negotiated.method,
      reason: negotiated.reason,
      directUrl: `/api/v1/files/${body.fileId}`,
      hlsPlaylistUrl,
      sessionId,
      quality: body.quality,
      hwAccel: settings.hwAccel,
      audioStreamIndex: negotiated.selectedAudioIndex,
      subtitleStreamIndex: negotiated.selectedSubtitleIndex,
      embeddedSubtitleUrls: profile.subtitleStreams.map((sub) => ({
        index: sub.index,
        language: sub.language,
        title: sub.title,
        codec: sub.codec,
        isDefault: sub.isDefault,
        isForced: sub.isForced,
        isTextBased: sub.isTextBased,
        url:
          sub.isTextBased && tools.ffmpegAvailable
            ? `/api/v1/video/files/${body.fileId}/subtitles/${sub.index}.vtt`
            : null,
      })),
      profile,
      warnings: negotiated.warnings,
      ffmpegAvailable: tools.ffmpegAvailable,
    };

    return { data: plan };
  });

  // Serve HLS playlist for an active transcode/remux session
  app.get(
    "/api/v1/video/sessions/:sessionId/index.m3u8",
    async (request, reply) => {
      const user = requireAuth(request);
      const { sessionId } = z
        .object({ sessionId: z.string().uuid() })
        .parse(request.params);
      const session = ctx.videoTranscode.getSessionForUser(sessionId, user.id);
      if (!session) throw new NotFoundError("Playback session not found");
      const playlist = await fs
        .readFile(path.join(session.tempDir, "index.m3u8"), "utf8")
        .catch(() => null);
      if (!playlist) throw new NotFoundError("HLS playlist not ready");
      reply
        .header("content-type", "application/vnd.apple.mpegurl")
        .header("cache-control", "no-store")
        .send(playlist);
    },
  );

  // Serve individual HLS segments with strict filename validation
  app.get(
    "/api/v1/video/sessions/:sessionId/:segment",
    async (request, reply) => {
      const user = requireAuth(request);
      const { sessionId, segment } = z
        .object({ sessionId: z.string().uuid(), segment: z.string() })
        .parse(request.params);
      if (!SEGMENT_FILENAME_RE.test(segment)) {
        throw new ValidationError("Invalid HLS segment name");
      }
      const session = ctx.videoTranscode.getSessionForUser(sessionId, user.id);
      if (!session) throw new NotFoundError("Playback session not found");
      const segPath = path.join(session.tempDir, segment);
      const data = await fs.readFile(segPath).catch(() => null);
      if (!data) throw new NotFoundError("HLS segment not found");
      reply
        .header("content-type", "video/mp2t")
        .header("cache-control", "private, max-age=3600")
        .send(data);
    },
  );

  // Stop & clean up an active transcode/remux session
  app.delete("/api/v1/video/sessions/:sessionId", async (request) => {
    const user = requireAuth(request);
    const { sessionId } = z
      .object({ sessionId: z.string().uuid() })
      .parse(request.params);
    const session = ctx.videoTranscode.getSessionForUser(sessionId, user.id);
    if (session) {
      await ctx.videoTranscode.stopSession(sessionId);
    }
    return { data: { stopped: true } };
  });

  // On-the-fly embedded text subtitle extraction to WebVTT
  app.get(
    "/api/v1/video/files/:fileId/subtitles/:streamIndex.vtt",
    async (request, reply) => {
      const user = requireAuth(request);
      const { fileId, streamIndex } = z
        .object({
          fileId: z.string().uuid(),
          streamIndex: z.coerce.number().int().min(0).max(64),
        })
        .parse(request.params);
      const { fullPath } = await resolveAuthorizedVideoFile(fileId, user);
      const vtt = await ctx.videoTranscode.extractSubtitleVtt(
        fullPath,
        streamIndex,
      );
      reply
        .header("content-type", "text/vtt; charset=utf-8")
        .header("cache-control", "private, max-age=3600")
        .send(vtt);
    },
  );

  // Admin video transcode settings & diagnostics
  app.get("/api/v1/admin/video/settings", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.SYSTEM_SETTINGS_READ);
    return { data: await ctx.videoTranscode.getSettings() };
  });

  app.put("/api/v1/admin/video/settings", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.SYSTEM_SETTINGS_WRITE);
    const patch = videoTranscodeSettingsSchema.partial().parse(request.body);
    const updated = await ctx.videoTranscode.updateSettings(patch);
    await ctx.audit.log(user.id, "video.settings.updated", patch);
    return { data: updated };
  });

  app.get("/api/v1/admin/video/diagnostics", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.SYSTEM_SETTINGS_READ);
    return { data: await ctx.videoTranscode.getDiagnostics() };
  });
}
