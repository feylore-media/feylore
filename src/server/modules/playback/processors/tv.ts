import type {
  MediaDomainProcessor,
  MediaProcessContext,
  MediaProcessResult,
} from "../domain-processor.js";
import * as schema from "../../../db/schema.js";
import { eq } from "drizzle-orm";
import type { FileService } from "../../files/service.js";
import { probeVideoFile } from "../../video/probe.js";

export class TvMediaProcessor implements MediaDomainProcessor {
  readonly domain = "tv";

  constructor(private readonly files: FileService) {}

  canProcess(input: {
    domain?: string;
    representationDomainModule?: string;
  }): boolean {
    return (
      input.domain === "tv" || input.representationDomainModule === "tv"
    );
  }

  async process(ctx: MediaProcessContext): Promise<MediaProcessResult> {
    if (!ctx.fileId) {
      return { logExcerpt: "No file for TV media process" };
    }

    const file = await this.files.getFile(ctx.fileId);
    const adapter = this.files.getStorageService().get(file.storageLocationId);
    const absolutePath = await adapter.resolve(file.relativePath);
    const profile = await probeVideoFile(absolutePath, {
      signal: ctx.signal,
    });
    const source = profile.probedBy;

    const durationSeconds =
      profile.durationSeconds && profile.durationSeconds > 0
        ? Math.round(profile.durationSeconds)
        : undefined;

    const primaryVideo = profile.videoStreams[0];
    const primaryAudio = profile.audioStreams[0];
    const payload: Record<string, unknown> = {
      videoProfile: profile,
      probeSource: source,
    };
    if (durationSeconds) payload.durationSeconds = durationSeconds;
    if (primaryVideo?.width) payload.width = primaryVideo.width;
    if (primaryVideo?.height) payload.height = primaryVideo.height;
    if (primaryVideo?.codec) payload.videoCodec = primaryVideo.codec;
    if (primaryAudio?.codec) payload.audioCodec = primaryAudio.codec;
    if (profile.container) payload.container = profile.container;

    const existing = await ctx.db.query.fileTechnicalMetadata.findFirst({
      where: eq(schema.fileTechnicalMetadata.fileId, ctx.fileId),
    });

    if (existing) {
      await ctx.db
        .update(schema.fileTechnicalMetadata)
        .set({
          extractor: "media.process.tv",
          payload: { ...existing.payload, ...payload },
          extractedAt: new Date(),
        })
        .where(eq(schema.fileTechnicalMetadata.id, existing.id));
    }

    if (durationSeconds && ctx.representationId) {
      const rep = await ctx.db.query.representations.findFirst({
        where: eq(schema.representations.id, ctx.representationId),
      });
      if (rep?.manifestationId) {
        const manifestation =
          await ctx.db.query.creativeWorkManifestations.findFirst({
            where: eq(
              schema.creativeWorkManifestations.id,
              rep.manifestationId,
            ),
          });
        if (manifestation) {
          const expression =
            await ctx.db.query.creativeWorkExpressions.findFirst({
              where: eq(
                schema.creativeWorkExpressions.id,
                manifestation.expressionId,
              ),
            });
          if (expression?.workType === "tv_episode") {
            const episode = await ctx.db.query.tvEpisodes.findFirst({
              where: eq(schema.tvEpisodes.id, expression.workId),
            });
            if (episode && episode.runtimeSeconds == null) {
              await ctx.db
                .update(schema.tvEpisodes)
                .set({
                  runtimeSeconds: durationSeconds,
                  updatedAt: new Date(),
                })
                .where(eq(schema.tvEpisodes.id, expression.workId));
            }
          }
        }
      }
    }

    return {
      logExcerpt: durationSeconds
        ? `Probed TV episode duration ${durationSeconds}s (${source})`
        : `TV video probe complete (${source})`,
      technicalMetadata: [
        {
          fileId: ctx.fileId,
          extractor: "media.process.tv",
          payload,
        },
      ],
    };
  }
}

export function createTvMediaProcessor(
  files: FileService,
): MediaDomainProcessor {
  return new TvMediaProcessor(files);
}
