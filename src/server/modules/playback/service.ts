import { and, asc, desc, eq, gte, isNull } from "drizzle-orm";
import type { Database } from "../../db/client.js";
import * as schema from "../../db/schema.js";
import { ForbiddenError, NotFoundError } from "../../../shared/errors.js";
import type { SubjectRef } from "../../../shared/subject.js";
import type {
  PlaybackLocator,
  PlaybackManifest,
  PlaybackMediaKind,
} from "../../../shared/playback.js";
import {
  isPlaybackComplete,
  PLAYBACK_HISTORY_EVENT_TYPES,
  playbackChaptersSchema,
} from "../../../shared/playback.js";
import { isPlaybackProgressLocator } from "../../../shared/progress-locator.js";
import type { LibraryMembershipService } from "../library-membership/service.js";
import type { RepresentationService } from "../representations/service.js";
import type { FileService } from "../files/service.js";
import type { UserStateService } from "../user-state/service.js";
import type { ActivityService } from "../activity/service.js";
import { ACTIVITY_TYPES } from "../../../shared/activity.js";
import { titleFromPath } from "../../../shared/subject.js";
import { ConsumptionSessionService } from "../consumption-sessions/service.js";

function canonicalMediaTypeForSubject(subjectType: string) {
  switch (subjectType) {
    case "audiobook":
      return "audiobooks" as const;
    case "movie":
      return "movies" as const;
    case "episode":
    case "tv_episode":
    case "tv":
      return "tv" as const;
    case "podcast_episode":
    case "podcast":
      return "podcasts" as const;
    case "track":
    case "music_track":
    case "music":
      return "music" as const;
    case "live_tv":
    case "channel":
      return "live_tv" as const;
    default:
      return "audiobooks" as const;
  }
}

export interface ResolvedWork {
  workType: string;
  workId: string;
  title: string;
  subtitle?: string;
  creators?: string[];
  narrators?: string[];
  coverFileId?: string | null;
}

const VIDEO_FORMATS = new Set([
  "video",
  "mp4",
  "mkv",
  "webm",
  "mov",
  "avi",
  "m4v",
]);

function mediaKindForFormat(format: string): PlaybackMediaKind {
  if (VIDEO_FORMATS.has(format)) return "video";
  return "audio";
}

export class PlaybackService {
  constructor(
    private readonly db: Database,
    private readonly libraryMembership: LibraryMembershipService,
    private readonly representations: RepresentationService,
    private readonly files: FileService,
    private readonly userState: UserStateService,
    private readonly activity: ActivityService,
  ) {}

  async resolveWorkFromRepresentation(
    representationId: string,
  ): Promise<ResolvedWork | null> {
    const rep = await this.representations.get(representationId);
    if (rep.domainModule === "music") {
      const track = await this.db.query.musicTracks.findFirst({
        where: eq(schema.musicTracks.representationId, representationId),
      });
      if (track) {
        if (rep.manifestationId) {
          const link = await this.db.$client.query(
            "SELECT 1 FROM creative_work_manifestations m JOIN creative_work_expressions e ON e.id=m.expression_id WHERE m.id=$1 AND ((e.work_type='album' AND e.work_id=$2) OR (e.work_type='track' AND e.work_id=$3))",
            [rep.manifestationId, track.albumId, track.id],
          );
          if (!link.rowCount) return null;
        }
        const album = await this.db.query.albums.findFirst({
          where: eq(schema.albums.id, track.albumId),
        });
        return {
          workType: "track",
          workId: track.id,
          title: track.title,
          coverFileId: album?.coverFileId,
          subtitle: album?.title,
        };
      }
    }
    if (!rep.manifestationId) return null;

    const manifestation =
      await this.db.query.creativeWorkManifestations.findFirst({
        where: eq(schema.creativeWorkManifestations.id, rep.manifestationId),
      });
    if (!manifestation) return null;

    const expression = await this.db.query.creativeWorkExpressions.findFirst({
      where: eq(schema.creativeWorkExpressions.id, manifestation.expressionId),
    });
    if (!expression) return null;

    const titleInfo = await this.resolveWorkTitle(
      expression.workType,
      expression.workId,
      manifestation.label ?? rep.format,
    );

    return {
      workType: expression.workType,
      workId: expression.workId,
      ...titleInfo,
    };
  }

  private async resolveWorkTitle(
    workType: string,
    workId: string,
    fallback: string,
  ): Promise<
    Pick<
      ResolvedWork,
      "title" | "subtitle" | "coverFileId" | "creators" | "narrators"
    >
  > {
    if (workType === "book") {
      const book = await this.db.query.books.findFirst({
        where: eq(schema.books.id, workId),
      });
      if (book) {
        return {
          title: book.title,
          subtitle: book.subtitle ?? undefined,
        };
      }
    }
    if (workType === "audiobook") {
      const audiobook = await this.db.query.audiobooks.findFirst({
        where: eq(schema.audiobooks.id, workId),
      });
      if (audiobook) {
        const [authors, narrators] = await Promise.all([
          this.db
            .select({ name: schema.audiobookAuthors.name })
            .from(schema.audiobookAuthors)
            .where(eq(schema.audiobookAuthors.audiobookId, workId))
            .orderBy(asc(schema.audiobookAuthors.sortOrder))
            .limit(100),
          this.db
            .select({ name: schema.audiobookNarrators.name })
            .from(schema.audiobookNarrators)
            .where(eq(schema.audiobookNarrators.audiobookId, workId))
            .orderBy(asc(schema.audiobookNarrators.sortOrder))
            .limit(100),
        ]);
        return {
          title: audiobook.title,
          creators: authors.map((author) => author.name),
          narrators: narrators.map((narrator) => narrator.name),
          coverFileId: audiobook.coverFileId,
          subtitle: audiobook.subtitle ?? undefined,
        };
      }
    }
    if (workType === "podcast_episode") {
      const episode = await this.db.query.podcastEpisodes.findFirst({
        where: eq(schema.podcastEpisodes.id, workId),
      });
      if (episode) {
        const show = await this.db.query.podcastShows.findFirst({
          where: eq(schema.podcastShows.id, episode.showId),
        });
        return {
          title: episode.title,
          coverFileId: episode.coverFileId ?? show?.coverFileId,
          subtitle: show?.title,
        };
      }
    }
    if (workType === "album") {
      const album = await this.db.query.albums.findFirst({
        where: eq(schema.albums.id, workId),
      });
      if (album) {
        return {
          title: album.title,
          coverFileId: album.coverFileId,
          subtitle: album.subtitle ?? undefined,
        };
      }
    }
    if (workType === "movie") {
      const movie = await this.db.query.movies.findFirst({
        where: eq(schema.movies.id, workId),
      });
      if (movie) {
        return {
          title: movie.title,
          coverFileId: movie.coverFileId,
          subtitle: movie.subtitle ?? undefined,
        };
      }
    }
    if (workType === "tv_episode") {
      const episode = await this.db.query.tvEpisodes.findFirst({
        where: eq(schema.tvEpisodes.id, workId),
      });
      if (episode) {
        const show = await this.db.query.tvShows.findFirst({
          where: eq(schema.tvShows.id, episode.showId),
        });
        const season = await this.db.query.tvSeasons.findFirst({
          where: eq(schema.tvSeasons.id, episode.seasonId),
        });
        const seasonNumber = season?.seasonNumber ?? 0;
        const episodeCode = `S${String(seasonNumber).padStart(2, "0")}E${String(episode.episodeNumber).padStart(2, "0")}`;
        return {
          title: episode.title,
          coverFileId: episode.coverFileId ?? show?.coverFileId,
          subtitle: show ? `${show.title} · ${episodeCode}` : episodeCode,
        };
      }
    }
    if (workType === "track") {
      const track = await this.db.query.musicTracks.findFirst({
        where: eq(schema.musicTracks.id, workId),
      });
      if (track) {
        const album = await this.db.query.albums.findFirst({
          where: eq(schema.albums.id, track.albumId),
        });
        return {
          title: track.title,
          coverFileId: album?.coverFileId,
          subtitle: album?.title,
        };
      }
    }
    return { title: fallback || "Untitled" };
  }

  async ensureRepresentationAccess(
    userId: string,
    representationId: string,
  ): Promise<ResolvedWork> {
    const work = await this.resolveWorkFromRepresentation(representationId);
    if (!work) {
      throw new ForbiddenError("Representation not accessible");
    }

    if (work.workType === "podcast_episode") {
      const episode = await this.db.query.podcastEpisodes.findFirst({
        where: eq(schema.podcastEpisodes.id, work.workId),
      });
      if (!episode || episode.unavailableAt) {
        throw new NotFoundError("Episode not available");
      }
      const show = await this.db.query.podcastShows.findFirst({
        where: eq(schema.podcastShows.id, episode.showId),
      });
      if (show?.localOwnerId && show.localOwnerId !== userId)
        throw new ForbiddenError("Local podcast is not in your library");
    } else if (work.workType === "track") {
      const track = await this.db.query.musicTracks.findFirst({
        where: eq(schema.musicTracks.id, work.workId),
      });
      if (
        !track ||
        !(await this.libraryMembership.listForUser(userId, "album")).some(
          (row) => row.targetId === track.albumId,
        )
      )
        throw new ForbiddenError("Album not in your library");
    } else if (work.workType === "tv_episode") {
      const episode = await this.db.query.tvEpisodes.findFirst({
        where: eq(schema.tvEpisodes.id, work.workId),
      });
      if (!episode) {
        throw new ForbiddenError("Work not in your library");
      }
      const memberships = await this.libraryMembership.listForUser(
        userId,
        "show",
      );
      if (!memberships.some((m) => m.targetId === episode.showId)) {
        throw new ForbiddenError("Work not in your library");
      }
    } else {
      const memberships = await this.libraryMembership.listForUser(
        userId,
        work.workType,
      );
      if (!memberships.some((m) => m.targetId === work.workId)) {
        throw new ForbiddenError("Work not in your library");
      }
    }

    const rep = await this.representations.get(representationId);
    if (rep.unavailableAt) {
      throw new NotFoundError("Representation unavailable");
    }

    return work;
  }

  async getPlaybackManifest(
    userId: string,
    representationId: string,
  ): Promise<PlaybackManifest> {
    const work = await this.ensureRepresentationAccess(
      userId,
      representationId,
    );
    const rep = await this.representations.get(representationId);
    const fileLinks = (
      await this.representations.listFilesForRepresentation(representationId)
    ).filter((link) => link.role === "content" || link.role == null);

    if (fileLinks.length === 0) {
      throw new NotFoundError("No playable files for representation");
    }

    const sources = await Promise.all(
      fileLinks.map(async (link) => {
        const file = await this.files.getFile(link.fileId);
        const technical = await this.db.query.fileTechnicalMetadata.findFirst({
          where: eq(schema.fileTechnicalMetadata.fileId, link.fileId),
        });
        const durationSeconds =
          typeof technical?.payload?.durationSeconds === "number"
            ? technical.payload.durationSeconds
            : undefined;
        const chapters = playbackChaptersSchema.safeParse(
          technical?.payload?.chapters,
        );

        return {
          fileId: file.id,
          url: `/api/v1/files/${file.id}/content`,
          mimeType: file.mediaType ?? undefined,
          durationSeconds,
          ...(chapters.success && chapters.data.length
            ? { chapters: chapters.data }
            : {}),
        };
      }),
    );

    const subject: SubjectRef = {
      type: work.workType as SubjectRef["type"],
      id: work.workId,
    };
    const companions = (
      await this.representations.listFilesForRepresentation(representationId)
    ).filter((link) =>
      ["subtitle", "artwork", "metadata"].includes(link.role ?? ""),
    );

    return {
      subject,
      representationId,
      title: work.title,
      subtitle: work.subtitle,
      creators: work.creators,
      narrators: work.narrators,
      artworkUrl: work.coverFileId
        ? `/api/v1/files/${work.coverFileId}/content`
        : undefined,
      mediaKind: mediaKindForFormat(rep.format),
      sources,
      ...(companions.length
        ? {
            companions: await Promise.all(
              companions.map(async (link) => {
                const file = await this.files.getFile(link.fileId);
                return {
                  fileId: file.id,
                  role: link.role as "subtitle" | "artwork" | "metadata",
                  url: `/api/v1/files/${file.id}/content`,
                  mimeType: file.mediaType ?? undefined,
                };
              }),
            ),
          }
        : {}),
      sessionMode: ["track", "movie", "tv_episode"].includes(work.workType)
        ? "persistent"
        : "ephemeral",
    };
  }

  async getPlaybackProgress(
    userId: string,
    subjectType: string,
    subjectId: string,
  ) {
    const progress = await this.userState.getProgress(
      userId,
      subjectType,
      subjectId,
    );
    if (!progress || !isPlaybackProgressLocator(progress.locator)) {
      return null;
    }
    return {
      locator: progress.locator,
      representationId: progress.representationId,
      updatedAt: progress.updatedAt,
      revision: progress.revision,
    };
  }

  async setPlaybackProgress(
    userId: string,
    subjectType: string,
    subjectId: string,
    locator: PlaybackLocator,
    representationId?: string,
    expectedRevision?: string | null,
  ) {
    const completed =
      locator.completed ??
      (locator.durationSeconds
        ? isPlaybackComplete(locator.positionSeconds, locator.durationSeconds)
        : false);

    const storedLocator: PlaybackLocator = {
      ...locator,
      completed,
    };

    const previous = await this.getPlaybackProgress(
      userId,
      subjectType,
      subjectId,
    );

    await this.userState.setProgress(
      userId,
      subjectType,
      subjectId,
      storedLocator,
      representationId,
      expectedRevision,
    );

    await this.userState.addHistory(
      userId,
      subjectType,
      subjectId,
      PLAYBACK_HISTORY_EVENT_TYPES.LISTENING_PROGRESS_UPDATED,
      { locator: storedLocator, representationId },
    );

    const prevPos = previous?.locator.positionSeconds ?? 0;
    const nextPos = storedLocator.positionSeconds ?? 0;
    const rawDelta = Math.round(nextPos - prevPos);
    const isSeek = rawDelta < 0 || rawDelta > 120;
    const activeSeconds =
      rawDelta > 0 && rawDelta <= 120
        ? rawDelta
        : rawDelta === 0 && !previous
          ? 1
          : 0;
    const now = new Date();
    const sessionStart = new Date(
      now.getTime() - Math.max(1, activeSeconds) * 1000,
    );
    const recentCutoff = new Date(now.getTime() - 5 * 60 * 1000);
    const [recentSession] = await this.db
      .select({ id: schema.consumptionSessions.id })
      .from(schema.consumptionSessions)
      .where(
        and(
          eq(schema.consumptionSessions.userId, userId),
          eq(schema.consumptionSessions.workType, subjectType),
          eq(schema.consumptionSessions.workId, subjectId),
          eq(schema.consumptionSessions.sourceApp, "feylore-web"),
          isNull(schema.consumptionSessions.dismissedAt),
          isNull(schema.consumptionSessions.mergedIntoSessionId),
          gte(schema.consumptionSessions.updatedAt, recentCutoff),
        ),
      )
      .orderBy(desc(schema.consumptionSessions.updatedAt))
      .limit(1);

    const rawSpeed = (locator as unknown as { playbackSpeed?: unknown })
      .playbackSpeed;
    const speed =
      typeof rawSpeed === "number" && rawSpeed >= 0.25 && rawSpeed <= 4
        ? rawSpeed
        : 1;
    const wasCompleted = previous?.locator.completed === true;
    const sessionService = new ConsumptionSessionService(this.db);
    await sessionService.recordHeartbeat(userId, {
      sessionId: recentSession?.id,
      mediaType: canonicalMediaTypeForSubject(subjectType),
      workType: subjectType,
      workId: subjectId,
      representationId: representationId ?? null,
      startedAt: sessionStart.toISOString(),
      endedAt: now.toISOString(),
      activeSeconds,
      playbackSpeed: speed,
      completedDuringSession: completed && !wasCompleted,
      isSeekOrBuffer: isSeek,
      sourceApp: "feylore-web",
    });

    const activityPayload = { subjectType, subjectId, representationId };
    if (!previous) {
      await this.activity.record(userId, ACTIVITY_TYPES.LISTENING_STARTED, {
        subjectType,
        subjectId,
        payload: activityPayload,
      });
    }

    if (completed) {
      await this.activity.record(userId, ACTIVITY_TYPES.LISTENING_FINISHED, {
        subjectType,
        subjectId,
        payload: activityPayload,
      });
    } else {
      await this.activity.record(
        userId,
        ACTIVITY_TYPES.LISTENING_PROGRESS_UPDATED,
        {
          subjectType,
          subjectId,
          payload: { ...activityPayload, locator: storedLocator },
        },
      );
    }

    return { locator: storedLocator };
  }

  async recordPlaybackEvent(
    userId: string,
    subjectType: string,
    subjectId: string,
    eventType: string,
    payload?: Record<string, unknown>,
  ) {
    await this.userState.addHistory(
      userId,
      subjectType,
      subjectId,
      eventType,
      payload,
    );
  }

  async listPlaybackHistory(userId: string, limit = 50) {
    const rows = await this.userState.listRecentHistoryByEventTypes(
      userId,
      Object.values(PLAYBACK_HISTORY_EVENT_TYPES),
      limit,
    );
    return rows.map((r) => ({
      id: r.id,
      subjectType: r.subjectType,
      subjectId: r.subjectId,
      eventType: r.eventType,
      payload: r.payload,
      occurredAt: r.occurredAt.toISOString(),
    }));
  }

  /** Resolve a display title from the first linked file when WEM chain is absent. */
  async provisionalTitleFromRepresentation(representationId: string) {
    const links =
      await this.representations.listFilesForRepresentation(representationId);
    if (links.length === 0) return "Untitled";
    const file = await this.files.getFile(links[0]!.fileId);
    return titleFromPath(file.relativePath);
  }
}
