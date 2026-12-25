import type {
  MediaDomainProcessor,
  MediaProcessContext,
  MediaProcessResult,
} from "../domain-processor.js";
import * as schema from "../../../db/schema.js";
import { eq } from "drizzle-orm";
import type { FileService } from "../../files/service.js";
import { probeVideoFile } from "../../video/probe.js";

export class MoviesMediaProcessor implements MediaDomainProcessor {
  readonly domain = "movie";

  constructor(private readonly files: FileService) {}

  canProcess(input: {
    domain?: string;
    representationDomainModule?: string;
  }): boolean {
    return (
      input.domain === "movie" || input.representationDomainModule === "movies"
    );
  }

  async process(ctx: MediaProcessContext): Promise<MediaProcessResult> {
    if (!ctx.fileId) {
      return { logExcerpt: "No file for movie media process" };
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
          extractor: "media.process.movie",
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
          if (expression?.workType === "movie") {
            const movie = await ctx.db.query.movies.findFirst({
              where: eq(schema.movies.id, expression.workId),
            });
            if (movie && movie.runtimeSeconds == null) {
              await ctx.db
                .update(schema.movies)
                .set({
                  runtimeSeconds: durationSeconds,
                  updatedAt: new Date(),
                })
                .where(eq(schema.movies.id, expression.workId));
            }
          }
        }
      }
    }

    return {
      logExcerpt: durationSeconds
        ? `Probed video duration ${durationSeconds}s (${source})`
        : `Video probe complete (${source})`,
      technicalMetadata: [
        {
          fileId: ctx.fileId,
          extractor: "media.process.movie",
          payload,
        },
      ],
    };
  }
}

export function createMoviesMediaProcessor(
  files: FileService,
): MediaDomainProcessor {
  return new MoviesMediaProcessor(files);
}
