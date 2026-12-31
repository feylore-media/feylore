import { and, asc, desc, eq, isNull, lte, or, sql } from "drizzle-orm";
import type { Database } from "../../db/client.js";
import * as schema from "../../db/schema.js";
import { generateId } from "../../security/crypto.js";
import {
  ConflictError,
  ForbiddenError,
  NotFoundError,
  ValidationError,
} from "../../../shared/errors.js";
import { PERMISSIONS } from "../../../shared/permissions.js";
import type { AuthUser } from "../authorization/service.js";
import type { ClubService } from "../clubs/service.js";
import type { FileService } from "../files/service.js";
import type { PlaybackService } from "./service.js";
import type { PlaybackPartyRealtimeHub } from "./party-realtime.js";
import type { RealtimeHub } from "../realtime/hub.js";
import type { MentionService } from "../mentions/service.js";
import type { DomainEventBus } from "../notifications/events.js";
import { normalizeProfileCosmetics } from "../../../shared/profile-cosmetics.js";
import {
  createPlaybackPartySchema,
  playbackPartyControlSchema,
  playbackPartyMessageSchema,
  playbackPartyRsvpSchema,
  playbackPartyTransferHostSchema,
  updatePlaybackPartySchema,
  type PlaybackPartyDetail,
  type PlaybackPartyMediaAccess,
  type PlaybackPartyMessagePublic,
  type PlaybackPartyParticipantPublic,
  type PlaybackPartyRole,
  type PlaybackPartyRsvp,
  type PlaybackPartySummary,
  type PlaybackPartySyncState,
} from "../../../shared/playback-party.js";

type PartyRow = typeof schema.playbackParties.$inferSelect;

const ABANDONED_PARTY_IDLE_MS = 2 * 60 * 60 * 1000;
const REMINDER_LEAD_MS = 15 * 60 * 1000;
const CUT_MISMATCH_SECONDS = 5;

export class PlaybackPartyService {
  private domainEvents?: DomainEventBus;
  private unifiedRealtime?: RealtimeHub;

  constructor(
    private readonly db: Database,
    private readonly clubs: ClubService,
    private readonly playback: PlaybackService,
    private readonly files: FileService,
    private readonly realtime: PlaybackPartyRealtimeHub,
    private readonly mentions: MentionService,
  ) {}

  setDomainEvents(events: DomainEventBus) {
    this.domainEvents = events;
  }

  setUnifiedRealtimeHub(hub: RealtimeHub) {
    this.unifiedRealtime = hub;
  }

  private async resolveWorkMeta(
    workSubjectType: string,
    workSubjectId: string,
  ): Promise<{
    title: string;
    subtitle: string | null;
    coverFileId: string | null;
  }> {
    if (workSubjectType === "movie") {
      const movie = await this.db.query.movies.findFirst({
        where: eq(schema.movies.id, workSubjectId),
      });
      if (!movie) throw new NotFoundError("Movie not found");
      return {
        title: movie.title,
        subtitle: movie.subtitle ?? null,
        coverFileId: movie.coverFileId ?? null,
      };
    }
    if (workSubjectType === "tv_episode") {
      const ep = await this.db.query.tvEpisodes.findFirst({
        where: eq(schema.tvEpisodes.id, workSubjectId),
      });
      if (!ep) throw new NotFoundError("TV episode not found");
      const [show, season] = await Promise.all([
        this.db.query.tvShows.findFirst({
          where: eq(schema.tvShows.id, ep.showId),
        }),
        this.db.query.tvSeasons.findFirst({
          where: eq(schema.tvSeasons.id, ep.seasonId),
        }),
      ]);
      const sNum = season?.seasonNumber ?? 0;
      const code = `S${String(sNum).padStart(2, "0")}E${String(ep.episodeNumber).padStart(2, "0")}`;
      return {
        title: ep.title,
        subtitle: show ? `${show.title} · ${code}` : code,
        coverFileId: ep.coverFileId ?? show?.coverFileId ?? null,
      };
    }
    throw new ValidationError(
      `Unsupported watch-party work type: ${workSubjectType}`,
    );
  }

  /**
   * Resolves a viewer's independent playback & file authorization for the
   * party's work. Never exposes fileId/representationId when unauthorized.
   */
  async resolveViewerMediaAccess(
    user: AuthUser,
    workSubjectType: string,
    workSubjectId: string,
    hostDurationSeconds?: number | null,
  ): Promise<PlaybackPartyMediaAccess> {
    if (!user.permissions.has(PERMISSIONS.FILES_READ)) {
      return { authorized: false, reason: "Missing file read permission" };
    }
    if (
      workSubjectType === "movie" &&
      !user.permissions.has(PERMISSIONS.MOVIES_READ)
    ) {
      return { authorized: false, reason: "Missing movies read permission" };
    }
    if (
      workSubjectType === "tv_episode" &&
      !user.permissions.has(PERMISSIONS.TV_READ)
    ) {
      return { authorized: false, reason: "Missing TV read permission" };
    }

    const candidates = await this.db
      .select({
        representationId: schema.representations.id,
        fileId: schema.files.id,
      })
      .from(schema.creativeWorkExpressions)
      .innerJoin(
        schema.creativeWorkManifestations,
        eq(
          schema.creativeWorkManifestations.expressionId,
          schema.creativeWorkExpressions.id,
        ),
      )
      .innerJoin(
        schema.representations,
        eq(
          schema.representations.manifestationId,
          schema.creativeWorkManifestations.id,
        ),
      )
      .innerJoin(
        schema.representationFiles,
        eq(
          schema.representationFiles.representationId,
          schema.representations.id,
        ),
      )
      .innerJoin(
        schema.files,
        eq(schema.files.id, schema.representationFiles.fileId),
      )
      .where(
        and(
          eq(schema.creativeWorkExpressions.workType, workSubjectType),
          eq(schema.creativeWorkExpressions.workId, workSubjectId),
        ),
      );

    if (candidates.length === 0) {
      return {
        authorized: false,
        reason: "No playable media file available in your library",
      };
    }

    const authorizedList: Array<{
      representationId: string;
      fileId: string;
      durationSeconds: number | null;
    }> = [];

    for (const candidate of candidates) {
      try {
        await this.playback.ensureRepresentationAccess(
          user.id,
          candidate.representationId,
        );
        await this.files.requireLibraryAccess(user.id, candidate.fileId);
        const tech = await this.db.query.fileTechnicalMetadata.findFirst({
          where: eq(schema.fileTechnicalMetadata.fileId, candidate.fileId),
        });
        const rawDuration =
          tech?.payload && typeof tech.payload.durationSeconds === "number"
            ? tech.payload.durationSeconds
            : null;
        authorizedList.push({
          representationId: candidate.representationId,
          fileId: candidate.fileId,
          durationSeconds: rawDuration,
        });
      } catch {
        // Viewer does not have access to this representation/library.
      }
    }

    if (authorizedList.length === 0) {
      return {
        authorized: false,
        reason: "You do not have library access to play this title",
      };
    }

    let chosen = authorizedList[0]!;
    if (hostDurationSeconds != null && authorizedList.length > 1) {
      chosen = authorizedList.reduce((best, curr) => {
        const bestDiff =
          best.durationSeconds == null
            ? Number.POSITIVE_INFINITY
            : Math.abs(best.durationSeconds - hostDurationSeconds);
        const currDiff =
          curr.durationSeconds == null
            ? Number.POSITIVE_INFINITY
            : Math.abs(curr.durationSeconds - hostDurationSeconds);
        return currDiff < bestDiff ? curr : best;
      }, chosen);
    }

    const cutMismatchWarning =
      hostDurationSeconds != null &&
      chosen.durationSeconds != null &&
      Math.abs(chosen.durationSeconds - hostDurationSeconds) >
        CUT_MISMATCH_SECONDS;

    return {
      authorized: true,
      representationId: chosen.representationId,
      fileId: chosen.fileId,
      durationSeconds: chosen.durationSeconds,
      hostDurationSeconds: hostDurationSeconds ?? null,
      cutMismatchWarning,
    };
  }

  async requirePartyAccess(user: AuthUser, partyId: string) {
    const party = await this.db.query.playbackParties.findFirst({
      where: eq(schema.playbackParties.id, partyId),
    });
    if (!party) throw new NotFoundError("Playback party not found");

    let canModerateClub = false;
    if (party.clubId) {
      if (!user.permissions.has(PERMISSIONS.CLUBS_READ)) {
        throw new ForbiddenError("Missing clubs.read permission");
      }
      const club = await this.clubs.requireView(user, party.clubId);
      const membership = await this.clubs.getMembership(party.clubId, user.id);
      if (!membership) {
        throw new ForbiddenError("Club membership required");
      }
      canModerateClub = await this.clubs.canModerate(user, club);
    } else {
      const participant =
        await this.db.query.playbackPartyParticipants.findFirst({
          where: and(
            eq(schema.playbackPartyParticipants.partyId, partyId),
            eq(schema.playbackPartyParticipants.userId, user.id),
          ),
        });
      if (!participant && party.hostUserId !== user.id) {
        throw new ForbiddenError("Playback party access required");
      }
    }

    const participant = await this.db.query.playbackPartyParticipants.findFirst(
      {
        where: and(
          eq(schema.playbackPartyParticipants.partyId, partyId),
          eq(schema.playbackPartyParticipants.userId, user.id),
        ),
      },
    );

    const isHost = party.hostUserId === user.id;
    const isCohost = participant?.role === "cohost";
    const canControl = isHost || isCohost || canModerateClub;
    const canManage = isHost || canModerateClub;

    return { party, participant, canControl, canManage };
  }

  private toSyncState(party: PartyRow): PlaybackPartySyncState {
    return {
      playbackState: party.playbackState,
      positionSeconds: party.positionSeconds,
      playbackRate: party.playbackRate,
      stateUpdatedAt: party.stateUpdatedAt.toISOString(),
      syncRevision: party.syncRevision,
      serverTime: new Date().toISOString(),
    };
  }

  private async listParticipants(
    partyId: string,
  ): Promise<PlaybackPartyParticipantPublic[]> {
    const rows = await this.db
      .select({
        userId: schema.playbackPartyParticipants.userId,
        role: schema.playbackPartyParticipants.role,
        rsvpStatus: schema.playbackPartyParticipants.rsvpStatus,
        joinedAt: schema.playbackPartyParticipants.joinedAt,
        leftAt: schema.playbackPartyParticipants.leftAt,
        displayName: schema.users.displayName,
        discriminator: schema.users.discriminator,
        profileHandle: schema.users.profileHandle,
        avatarFileId: schema.users.avatarFileId,
        cosmetics: schema.userProfiles.cosmetics,
      })
      .from(schema.playbackPartyParticipants)
      .innerJoin(
        schema.users,
        eq(schema.users.id, schema.playbackPartyParticipants.userId),
      )
      .leftJoin(
        schema.userProfiles,
        eq(schema.userProfiles.userId, schema.users.id),
      )
      .where(
        and(
          eq(schema.playbackPartyParticipants.partyId, partyId),
          isNull(schema.users.disabledAt),
        ),
      )
      .orderBy(asc(schema.users.displayName));

    return rows.map((r) => ({
      userId: r.userId,
      displayName: r.displayName,
      discriminator: r.discriminator,
      profileHandle: r.profileHandle,
      avatarUrl: r.avatarFileId
        ? `/api/v1/users/${encodeURIComponent(r.userId)}/avatar?v=${encodeURIComponent(r.avatarFileId)}`
        : null,
      cosmetics: normalizeProfileCosmetics(r.cosmetics),
      role: r.role as PlaybackPartyRole,
      rsvpStatus: r.rsvpStatus as PlaybackPartyRsvp,
      joinedAt: r.joinedAt?.toISOString() ?? null,
      leftAt: r.leftAt?.toISOString() ?? null,
      isConnected: this.realtime.isUserConnected(partyId, r.userId),
    }));
  }

  async createParty(user: AuthUser, rawInput: unknown): Promise<string> {
    const input = createPlaybackPartySchema.parse(rawInput);

    if (input.clubId) {
      if (!user.permissions.has(PERMISSIONS.CLUBS_WRITE)) {
        throw new ForbiddenError("Missing clubs.write permission");
      }
      const club = await this.clubs.requireView(user, input.clubId);
      const membership = await this.clubs.getMembership(input.clubId, user.id);
      if (!membership) throw new ForbiddenError("Club membership required");
      if (!(await this.clubs.canModerate(user, club))) {
        throw new ForbiddenError(
          "Moderator access required to host a club watch party",
        );
      }

      if (input.clubReadId) {
        const read = await this.db.query.clubReads.findFirst({
          where: and(
            eq(schema.clubReads.id, input.clubReadId),
            eq(schema.clubReads.clubId, input.clubId),
          ),
        });
        if (!read) throw new NotFoundError("Club selection not found");
      }
      if (input.clubOccurrenceId) {
        const occ = await this.db.query.clubScheduleOccurrences.findFirst({
          where: and(
            eq(schema.clubScheduleOccurrences.id, input.clubOccurrenceId),
            eq(schema.clubScheduleOccurrences.clubId, input.clubId),
          ),
        });
        if (!occ) throw new NotFoundError("Club schedule occurrence not found");
      }
    }

    const meta = await this.resolveWorkMeta(
      input.workSubjectType,
      input.workSubjectId,
    );

    // Host must have independent playback access to host a watch party for this work.
    const hostAccess = await this.resolveViewerMediaAccess(
      user,
      input.workSubjectType,
      input.workSubjectId,
    );
    if (!hostAccess.authorized) {
      throw new ForbiddenError(
        hostAccess.reason ?? "You do not have playback access to this title",
      );
    }

    const now = new Date();
    const scheduledStartAt = input.scheduledStartAt
      ? new Date(input.scheduledStartAt)
      : null;
    if (scheduledStartAt && scheduledStartAt.getTime() <= now.getTime()) {
      throw new ValidationError("Scheduled start time must be in the future");
    }

    const isScheduled = Boolean(scheduledStartAt);
    const id = generateId();
    const title =
      input.title ??
      (meta.subtitle ? `${meta.subtitle} — ${meta.title}` : meta.title);

    let inviteIds: string[] = [];
    if (input.clubId) {
      const members = await this.db
        .select({ userId: schema.clubMembers.userId })
        .from(schema.clubMembers)
        .where(eq(schema.clubMembers.clubId, input.clubId));
      const memberSet = new Set(members.map((m) => m.userId));
      if (input.inviteAllClubMembers) {
        inviteIds = [...memberSet].filter((uid) => uid !== user.id);
      } else if (input.inviteUserIds?.length) {
        inviteIds = input.inviteUserIds.filter(
          (uid) => uid !== user.id && memberSet.has(uid),
        );
      }
    } else if (input.inviteUserIds?.length) {
      inviteIds = [...new Set(input.inviteUserIds)].filter(
        (uid) => uid !== user.id,
      );
    }

    await this.db.transaction(async (tx) => {
      await tx.insert(schema.playbackParties).values({
        id,
        hostUserId: user.id,
        clubId: input.clubId ?? null,
        clubReadId: input.clubReadId ?? null,
        clubOccurrenceId: input.clubOccurrenceId ?? null,
        mediaKind: input.mediaKind,
        workSubjectType: input.workSubjectType,
        workSubjectId: input.workSubjectId,
        title,
        status: isScheduled ? "scheduled" : "active",
        scheduledStartAt,
        startedAt: isScheduled ? null : now,
        playbackState: "paused",
        positionSeconds: 0,
        playbackRate: 1,
        stateUpdatedAt: now,
        syncRevision: 1,
      });

      const participantRows: Array<
        typeof schema.playbackPartyParticipants.$inferInsert
      > = [
        {
          partyId: id,
          userId: user.id,
          role: "host",
          rsvpStatus: "going",
          joinedAt: isScheduled ? null : now,
          lastSeenAt: now,
        },
        ...inviteIds.map((uid) => ({
          partyId: id,
          userId: uid,
          role: "participant" as const,
          rsvpStatus: "invited" as const,
        })),
      ];
      await tx.insert(schema.playbackPartyParticipants).values(participantRows);
    });

    if (this.domainEvents && inviteIds.length > 0) {
      void this.domainEvents.publish(
        "playback.party.invited",
        {
          partyId: id,
          clubId: input.clubId ?? null,
          title,
          recipientUserIds: inviteIds,
          actorDisplayName: user.displayName,
          scheduledStartAt: scheduledStartAt?.toISOString() ?? null,
        },
        { actorUserId: user.id },
      );
    }

    return id;
  }

  async listForClub(
    user: AuthUser,
    clubId: string,
    limit = 20,
  ): Promise<PlaybackPartySummary[]> {
    if (!user.permissions.has(PERMISSIONS.CLUBS_READ)) {
      throw new ForbiddenError("Missing clubs.read permission");
    }
    await this.clubs.requireView(user, clubId);
    const membership = await this.clubs.getMembership(clubId, user.id);
    if (!membership) throw new ForbiddenError("Club membership required");

    const rows = await this.db
      .select()
      .from(schema.playbackParties)
      .where(eq(schema.playbackParties.clubId, clubId))
      .orderBy(
        sql`CASE WHEN ${schema.playbackParties.status} = 'active' THEN 0 WHEN ${schema.playbackParties.status} = 'scheduled' THEN 1 ELSE 2 END`,
        asc(schema.playbackParties.scheduledStartAt),
        desc(schema.playbackParties.createdAt),
      )
      .limit(Math.min(Math.max(limit, 1), 50));

    return Promise.all(rows.map((row) => this.buildSummary(user, row)));
  }

  private async buildSummary(
    user: AuthUser,
    party: PartyRow,
  ): Promise<PlaybackPartySummary> {
    const [meta, counts, participant, canModerateClub] = await Promise.all([
      this.resolveWorkMeta(party.workSubjectType, party.workSubjectId).catch(
        () => ({
          title: party.title,
          subtitle: null,
          coverFileId: null,
        }),
      ),
      this.db.execute<{ total: number; going: number }>(
        sql`SELECT count(*)::int AS total, count(*) FILTER (WHERE rsvp_status = 'going')::int AS going FROM playback_party_participants WHERE party_id = ${party.id}`,
      ),
      this.db.query.playbackPartyParticipants.findFirst({
        where: and(
          eq(schema.playbackPartyParticipants.partyId, party.id),
          eq(schema.playbackPartyParticipants.userId, user.id),
        ),
      }),
      party.clubId
        ? this.clubs
            .getClub(party.clubId)
            .then((c) => this.clubs.canModerate(user, c))
            .catch(() => false)
        : Promise.resolve(false),
    ]);

    const isHost = party.hostUserId === user.id;
    const isCohost = participant?.role === "cohost";

    return {
      id: party.id,
      hostUserId: party.hostUserId,
      clubId: party.clubId,
      clubReadId: party.clubReadId,
      clubOccurrenceId: party.clubOccurrenceId,
      mediaKind: party.mediaKind,
      workSubjectType: party.workSubjectType,
      workSubjectId: party.workSubjectId,
      workTitle: meta.title,
      workSubtitle: meta.subtitle,
      coverFileId: meta.coverFileId,
      title: party.title,
      status: party.status,
      scheduledStartAt: party.scheduledStartAt?.toISOString() ?? null,
      startedAt: party.startedAt?.toISOString() ?? null,
      endedAt: party.endedAt?.toISOString() ?? null,
      cancelledAt: party.cancelledAt?.toISOString() ?? null,
      participantCount: counts.rows[0]?.total ?? 0,
      goingCount: counts.rows[0]?.going ?? 0,
      canControl: isHost || isCohost || canModerateClub,
      canManage: isHost || canModerateClub,
      viewerRsvp: (participant?.rsvpStatus as PlaybackPartyRsvp) ?? null,
      viewerJoined: Boolean(participant?.joinedAt && !participant.leftAt),
      createdAt: party.createdAt.toISOString(),
    };
  }

  async getDetail(
    user: AuthUser,
    partyId: string,
  ): Promise<PlaybackPartyDetail> {
    const { party } = await this.requirePartyAccess(user, partyId);
    const [summary, participants, hostDuration, viewerMediaAccess] =
      await Promise.all([
        this.buildSummary(user, party),
        this.listParticipants(partyId),
        this.getHostDurationSeconds(party),
        this.resolveViewerMediaAccess(
          user,
          party.workSubjectType,
          party.workSubjectId,
        ),
      ]);

    const finalAccess: PlaybackPartyMediaAccess = {
      ...viewerMediaAccess,
      hostDurationSeconds: hostDuration,
      cutMismatchWarning:
        viewerMediaAccess.authorized &&
        hostDuration != null &&
        viewerMediaAccess.durationSeconds != null &&
        Math.abs(viewerMediaAccess.durationSeconds - hostDuration) >
          CUT_MISMATCH_SECONDS,
    };

    return {
      ...summary,
      sync: this.toSyncState(party),
      participants,
      viewerMediaAccess: finalAccess,
    };
  }

  private async getHostDurationSeconds(
    party: PartyRow,
  ): Promise<number | null> {
    const row = await this.db
      .select({ payload: schema.fileTechnicalMetadata.payload })
      .from(schema.creativeWorkExpressions)
      .innerJoin(
        schema.creativeWorkManifestations,
        eq(
          schema.creativeWorkManifestations.expressionId,
          schema.creativeWorkExpressions.id,
        ),
      )
      .innerJoin(
        schema.representations,
        eq(
          schema.representations.manifestationId,
          schema.creativeWorkManifestations.id,
        ),
      )
      .innerJoin(
        schema.representationFiles,
        eq(
          schema.representationFiles.representationId,
          schema.representations.id,
        ),
      )
      .innerJoin(
        schema.fileTechnicalMetadata,
        eq(
          schema.fileTechnicalMetadata.fileId,
          schema.representationFiles.fileId,
        ),
      )
      .where(
        and(
          eq(schema.creativeWorkExpressions.workType, party.workSubjectType),
          eq(schema.creativeWorkExpressions.workId, party.workSubjectId),
        ),
      )
      .limit(1);

    const payload = row[0]?.payload;
    return payload && typeof payload.durationSeconds === "number"
      ? payload.durationSeconds
      : null;
  }

  async updateParty(
    user: AuthUser,
    partyId: string,
    rawInput: unknown,
  ): Promise<PlaybackPartyDetail> {
    const input = updatePlaybackPartySchema.parse(rawInput);
    const { party, canManage } = await this.requirePartyAccess(user, partyId);
    if (!canManage)
      throw new ForbiddenError("Only host or moderator can update");
    if (party.status === "ended" || party.status === "cancelled") {
      throw new ValidationError("Cannot update a finished or cancelled party");
    }

    const nextStart = input.scheduledStartAt
      ? new Date(input.scheduledStartAt)
      : party.scheduledStartAt;
    if (
      party.status === "scheduled" &&
      nextStart &&
      nextStart.getTime() <= Date.now()
    ) {
      throw new ValidationError("Scheduled start time must be in the future");
    }

    await this.db
      .update(schema.playbackParties)
      .set({
        title: input.title ?? party.title,
        scheduledStartAt: nextStart,
        reminderSentAt:
          input.scheduledStartAt !== undefined ? null : party.reminderSentAt,
        updatedAt: new Date(),
      })
      .where(eq(schema.playbackParties.id, partyId));

    return this.getDetail(user, partyId);
  }

  async startParty(
    user: AuthUser,
    partyId: string,
  ): Promise<PlaybackPartyDetail> {
    const { party, canManage } = await this.requirePartyAccess(user, partyId);
    if (!canManage)
      throw new ForbiddenError("Only host or moderator can start");
    if (party.status === "ended" || party.status === "cancelled") {
      throw new ConflictError("Party has already ended or been cancelled");
    }
    if (party.status === "scheduled") {
      const now = new Date();
      await this.db
        .update(schema.playbackParties)
        .set({
          status: "active",
          startedAt: now,
          stateUpdatedAt: now,
          syncRevision: party.syncRevision + 1,
          updatedAt: now,
        })
        .where(eq(schema.playbackParties.id, partyId));

      const participants = await this.listParticipants(partyId);
      const notifyIds = participants
        .filter((p) => p.userId !== user.id && p.rsvpStatus !== "declined")
        .map((p) => p.userId);
      if (this.domainEvents && notifyIds.length > 0) {
        void this.domainEvents.publish(
          "playback.party.started",
          {
            partyId,
            clubId: party.clubId,
            title: party.title,
            recipientUserIds: notifyIds,
            actorDisplayName: user.displayName,
          },
          { actorUserId: user.id },
        );
      }
    }
    return this.getDetail(user, partyId);
  }

  async rsvp(
    user: AuthUser,
    partyId: string,
    rawInput: unknown,
  ): Promise<PlaybackPartyDetail> {
    const input = playbackPartyRsvpSchema.parse(rawInput);
    const { party } = await this.requirePartyAccess(user, partyId);
    if (party.status === "ended" || party.status === "cancelled") {
      throw new ConflictError("Party is no longer active");
    }
    const now = new Date();
    await this.db
      .insert(schema.playbackPartyParticipants)
      .values({
        partyId,
        userId: user.id,
        role: party.hostUserId === user.id ? "host" : "participant",
        rsvpStatus: input.rsvpStatus,
        updatedAt: now,
      })
      .onConflictDoUpdate({
        target: [
          schema.playbackPartyParticipants.partyId,
          schema.playbackPartyParticipants.userId,
        ],
        set: { rsvpStatus: input.rsvpStatus, updatedAt: now },
      });

    const participants = await this.listParticipants(partyId);
    this.realtime.broadcast(partyId, {
      type: "party.participant",
      participants,
    });
    return this.getDetail(user, partyId);
  }

  async joinParty(
    user: AuthUser,
    partyId: string,
  ): Promise<PlaybackPartyDetail> {
    const { party } = await this.requirePartyAccess(user, partyId);
    if (party.status === "ended" || party.status === "cancelled") {
      throw new ConflictError("Party has ended or been cancelled");
    }
    const now = new Date();
    await this.db
      .insert(schema.playbackPartyParticipants)
      .values({
        partyId,
        userId: user.id,
        role: party.hostUserId === user.id ? "host" : "participant",
        rsvpStatus: "going",
        joinedAt: now,
        leftAt: null,
        lastSeenAt: now,
        updatedAt: now,
      })
      .onConflictDoUpdate({
        target: [
          schema.playbackPartyParticipants.partyId,
          schema.playbackPartyParticipants.userId,
        ],
        set: {
          rsvpStatus: "going",
          joinedAt: now,
          leftAt: null,
          lastSeenAt: now,
          updatedAt: now,
        },
      });

    const participants = await this.listParticipants(partyId);
    this.realtime.broadcast(partyId, {
      type: "party.participant",
      participants,
    });
    return this.getDetail(user, partyId);
  }

  async leaveParty(
    user: AuthUser,
    partyId: string,
  ): Promise<{ hostTransferredTo?: string | null }> {
    const { party } = await this.requirePartyAccess(user, partyId);
    const now = new Date();
    let hostTransferredTo: string | null = null;

    await this.db.transaction(async (tx) => {
      await tx
        .update(schema.playbackPartyParticipants)
        .set({ leftAt: now, updatedAt: now })
        .where(
          and(
            eq(schema.playbackPartyParticipants.partyId, partyId),
            eq(schema.playbackPartyParticipants.userId, user.id),
          ),
        );

      // If host leaves an active party, transfer host to an active cohost/participant if available.
      if (party.hostUserId === user.id && party.status === "active") {
        const nextHost = await tx.query.playbackPartyParticipants.findFirst({
          where: and(
            eq(schema.playbackPartyParticipants.partyId, partyId),
            sql`${schema.playbackPartyParticipants.userId} <> ${user.id}`,
            sql`${schema.playbackPartyParticipants.joinedAt} IS NOT NULL`,
            isNull(schema.playbackPartyParticipants.leftAt),
          ),
          orderBy: [
            sql`CASE WHEN ${schema.playbackPartyParticipants.role} = 'cohost' THEN 0 ELSE 1 END`,
            asc(schema.playbackPartyParticipants.joinedAt),
          ],
        });
        if (nextHost) {
          hostTransferredTo = nextHost.userId;
          await tx
            .update(schema.playbackParties)
            .set({ hostUserId: nextHost.userId, updatedAt: now })
            .where(eq(schema.playbackParties.id, partyId));
          await tx
            .update(schema.playbackPartyParticipants)
            .set({ role: "host", updatedAt: now })
            .where(
              and(
                eq(schema.playbackPartyParticipants.partyId, partyId),
                eq(schema.playbackPartyParticipants.userId, nextHost.userId),
              ),
            );
          await tx
            .update(schema.playbackPartyParticipants)
            .set({ role: "participant", updatedAt: now })
            .where(
              and(
                eq(schema.playbackPartyParticipants.partyId, partyId),
                eq(schema.playbackPartyParticipants.userId, user.id),
              ),
            );
        }
      }
    });

    const participants = await this.listParticipants(partyId);
    this.realtime.broadcast(partyId, {
      type: "party.participant",
      participants,
    });
    return { hostTransferredTo };
  }

  async transferHost(
    user: AuthUser,
    partyId: string,
    rawInput: unknown,
  ): Promise<PlaybackPartyDetail> {
    const { targetUserId } = playbackPartyTransferHostSchema.parse(rawInput);
    const { party, canManage } = await this.requirePartyAccess(user, partyId);
    if (!canManage)
      throw new ForbiddenError("Only host or moderator can transfer host");

    const target = await this.db.query.playbackPartyParticipants.findFirst({
      where: and(
        eq(schema.playbackPartyParticipants.partyId, partyId),
        eq(schema.playbackPartyParticipants.userId, targetUserId),
      ),
    });
    if (!target) throw new NotFoundError("Target participant not found");

    const now = new Date();
    await this.db.transaction(async (tx) => {
      await tx
        .update(schema.playbackParties)
        .set({ hostUserId: targetUserId, updatedAt: now })
        .where(eq(schema.playbackParties.id, partyId));
      await tx
        .update(schema.playbackPartyParticipants)
        .set({ role: "participant", updatedAt: now })
        .where(
          and(
            eq(schema.playbackPartyParticipants.partyId, partyId),
            eq(schema.playbackPartyParticipants.userId, party.hostUserId),
          ),
        );
      await tx
        .update(schema.playbackPartyParticipants)
        .set({ role: "host", updatedAt: now })
        .where(
          and(
            eq(schema.playbackPartyParticipants.partyId, partyId),
            eq(schema.playbackPartyParticipants.userId, targetUserId),
          ),
        );
    });

    const participants = await this.listParticipants(partyId);
    this.realtime.broadcast(partyId, {
      type: "party.participant",
      participants,
    });
    return this.getDetail(user, partyId);
  }

  async cancelParty(user: AuthUser, partyId: string): Promise<void> {
    const { party, canManage } = await this.requirePartyAccess(user, partyId);
    if (!canManage)
      throw new ForbiddenError("Only host or moderator can cancel");
    if (party.status === "ended" || party.status === "cancelled") return;

    const now = new Date();
    await this.db
      .update(schema.playbackParties)
      .set({ status: "cancelled", cancelledAt: now, updatedAt: now })
      .where(eq(schema.playbackParties.id, partyId));

    const participants = await this.listParticipants(partyId);
    this.realtime.closeParty(partyId, "cancelled", "cancelled_by_host");

    const notifyIds = participants
      .filter((p) => p.userId !== user.id && p.rsvpStatus !== "declined")
      .map((p) => p.userId);
    if (this.domainEvents && notifyIds.length > 0) {
      void this.domainEvents.publish(
        "playback.party.cancelled",
        {
          partyId,
          clubId: party.clubId,
          title: party.title,
          recipientUserIds: notifyIds,
          actorDisplayName: user.displayName,
        },
        { actorUserId: user.id },
      );
    }
  }

  async endParty(user: AuthUser, partyId: string): Promise<void> {
    const { party, canManage } = await this.requirePartyAccess(user, partyId);
    if (!canManage) throw new ForbiddenError("Only host or moderator can end");
    if (party.status === "ended" || party.status === "cancelled") return;

    const now = new Date();
    await this.db
      .update(schema.playbackParties)
      .set({
        status: "ended",
        endedAt: now,
        playbackState: "paused",
        updatedAt: now,
      })
      .where(eq(schema.playbackParties.id, partyId));

    this.realtime.closeParty(partyId, "ended", "ended_by_host");
  }

  async applyControl(
    user: AuthUser,
    partyId: string,
    rawInput: unknown,
  ): Promise<PlaybackPartySyncState> {
    const input = playbackPartyControlSchema.parse(rawInput);
    const { canControl } = await this.requirePartyAccess(user, partyId);
    if (!canControl) {
      throw new ForbiddenError(
        "Only host or co-host can control party playback",
      );
    }

    const updated = await this.db.transaction(async (tx) => {
      const locked = await tx
        .select()
        .from(schema.playbackParties)
        .where(eq(schema.playbackParties.id, partyId))
        .for("update");
      const row = locked[0];
      if (!row) throw new NotFoundError("Playback party not found");
      if (row.status !== "active") {
        throw new ConflictError("Playback party is not active");
      }
      if (
        input.expectedRevision !== undefined &&
        input.expectedRevision < row.syncRevision
      ) {
        throw new ConflictError("Stale playback command revision");
      }

      const now = new Date();
      const elapsedSeconds =
        row.playbackState === "playing"
          ? Math.max(
              0,
              (now.getTime() - new Date(row.stateUpdatedAt).getTime()) / 1000,
            ) * row.playbackRate
          : 0;
      const currentEffectivePos = row.positionSeconds + elapsedSeconds;

      let nextState = row.playbackState;
      let nextPos =
        input.positionSeconds !== undefined
          ? input.positionSeconds
          : currentEffectivePos;
      let nextRate = row.playbackRate;

      if (input.action === "play") {
        nextState = "playing";
      } else if (input.action === "pause") {
        nextState = "paused";
      } else if (input.action === "seek") {
        if (input.positionSeconds === undefined) {
          throw new ValidationError("positionSeconds is required for seek");
        }
        nextPos = input.positionSeconds;
      } else if (input.action === "rate") {
        if (input.playbackRate === undefined) {
          throw new ValidationError("playbackRate is required for rate");
        }
        nextRate = input.playbackRate;
      }

      const nextRevision = row.syncRevision + 1;
      await tx
        .update(schema.playbackParties)
        .set({
          playbackState: nextState,
          positionSeconds: nextPos,
          playbackRate: nextRate,
          stateUpdatedAt: now,
          syncRevision: nextRevision,
          updatedAt: now,
        })
        .where(eq(schema.playbackParties.id, partyId));

      await tx
        .update(schema.playbackPartyParticipants)
        .set({ lastSeenAt: now, updatedAt: now })
        .where(
          and(
            eq(schema.playbackPartyParticipants.partyId, partyId),
            eq(schema.playbackPartyParticipants.userId, user.id),
          ),
        );

      return {
        playbackState: nextState,
        positionSeconds: nextPos,
        playbackRate: nextRate,
        stateUpdatedAt: now.toISOString(),
        syncRevision: nextRevision,
        serverTime: now.toISOString(),
      } satisfies PlaybackPartySyncState;
    });

    this.realtime.broadcast(partyId, {
      type: "party.state",
      sync: updated,
      actorUserId: user.id,
    });
    return updated;
  }

  async listMessages(
    user: AuthUser,
    partyId: string,
    limit = 50,
  ): Promise<PlaybackPartyMessagePublic[]> {
    await this.requirePartyAccess(user, partyId);
    const bounded = Math.min(Math.max(limit, 1), 50);

    const rows = await this.db
      .select({
        message: schema.playbackPartyMessages,
        displayName: schema.users.displayName,
        discriminator: schema.users.discriminator,
        profileHandle: schema.users.profileHandle,
        cosmetics: schema.userProfiles.cosmetics,
      })
      .from(schema.playbackPartyMessages)
      .innerJoin(
        schema.users,
        eq(schema.users.id, schema.playbackPartyMessages.authorUserId),
      )
      .leftJoin(
        schema.userProfiles,
        eq(schema.userProfiles.userId, schema.users.id),
      )
      .where(eq(schema.playbackPartyMessages.partyId, partyId))
      .orderBy(
        desc(schema.playbackPartyMessages.createdAt),
        desc(schema.playbackPartyMessages.id),
      )
      .limit(bounded);

    const ordered = [...rows].reverse();
    const mentionMap = await this.mentions.loadForSources(
      "playback_party_message",
      ordered.map((r) => r.message.id),
    );

    return ordered.map((r) => ({
      id: r.message.id,
      partyId: r.message.partyId,
      authorUserId: r.message.authorUserId,
      authorDisplayName: r.displayName,
      authorDiscriminator: r.discriminator,
      authorProfileHandle: r.profileHandle,
      authorCosmetics: normalizeProfileCosmetics(r.cosmetics),
      body: r.message.body,
      mentions: mentionMap.get(r.message.id) ?? [],
      createdAt: r.message.createdAt.toISOString(),
    }));
  }

  async postMessage(
    user: AuthUser,
    partyId: string,
    rawInput: unknown,
  ): Promise<PlaybackPartyMessagePublic> {
    const input = playbackPartyMessageSchema.parse(rawInput);
    const { party } = await this.requirePartyAccess(user, partyId);
    if (party.status === "ended" || party.status === "cancelled") {
      throw new ConflictError("Cannot post in a finished or cancelled party");
    }

    const id = generateId();
    const now = new Date();
    const href = party.clubId
      ? `/clubs/${party.clubId}/watch-parties/${partyId}`
      : `/watch-parties/${partyId}`;

    const mentionInput = {
      authorUserId: user.id,
      authorDisplayName: user.displayName,
      authorDiscriminator: user.discriminator,
      authorProfileHandle: user.profileHandle,
      sourceType: "playback_party_message" as const,
      sourceId: id,
      contextType: "playback_party" as const,
      contextId: partyId,
      body: input.body,
      href,
      spoilerProtected: false,
      contextLabel: party.title,
    };

    let resolvedMentions: PlaybackPartyMessagePublic["mentions"] = [];
    let notifyUserIds: string[] = [];

    await this.db.transaction(async (tx) => {
      await tx.insert(schema.playbackPartyMessages).values({
        id,
        partyId,
        authorUserId: user.id,
        body: input.body,
        createdAt: now,
      });
      const resolved = await this.mentions.resolveAndPersist(tx, mentionInput);
      resolvedMentions = resolved.mentions;
      notifyUserIds = resolved.notifyUserIds;
    });

    await this.mentions.emitMentionNotifications(mentionInput, notifyUserIds);

    const profile = await this.db.query.userProfiles.findFirst({
      where: eq(schema.userProfiles.userId, user.id),
    });

    const msg: PlaybackPartyMessagePublic = {
      id,
      partyId,
      authorUserId: user.id,
      authorDisplayName: user.displayName,
      authorDiscriminator: user.discriminator,
      authorProfileHandle: user.profileHandle,
      authorCosmetics: normalizeProfileCosmetics(profile?.cosmetics),
      body: input.body,
      mentions: resolvedMentions,
      createdAt: now.toISOString(),
    };

    this.realtime.broadcast(partyId, { type: "party.message", message: msg });
    return msg;
  }

  /**
   * Worker sweep: emits idempotent pre-start reminders within 15 minutes of
   * `scheduledStartAt` and closes abandoned active parties.
   */
  async runWorkerSweep(now = new Date()): Promise<{
    remindersSent: number;
    abandonedEnded: number;
  }> {
    const reminderCutoff = new Date(now.getTime() + REMINDER_LEAD_MS);
    const dueForReminder = await this.db
      .select()
      .from(schema.playbackParties)
      .where(
        and(
          eq(schema.playbackParties.status, "scheduled"),
          isNull(schema.playbackParties.reminderSentAt),
          lte(schema.playbackParties.scheduledStartAt, reminderCutoff),
          sql`${schema.playbackParties.scheduledStartAt} > ${now}`,
        ),
      )
      .limit(100);

    let remindersSent = 0;
    for (const party of dueForReminder) {
      const claimed = await this.db
        .update(schema.playbackParties)
        .set({ reminderSentAt: now, updatedAt: now })
        .where(
          and(
            eq(schema.playbackParties.id, party.id),
            isNull(schema.playbackParties.reminderSentAt),
          ),
        )
        .returning({ id: schema.playbackParties.id });
      if (claimed.length === 0) continue;

      const participants = await this.db
        .select({ userId: schema.playbackPartyParticipants.userId })
        .from(schema.playbackPartyParticipants)
        .where(
          and(
            eq(schema.playbackPartyParticipants.partyId, party.id),
            or(
              eq(schema.playbackPartyParticipants.rsvpStatus, "going"),
              eq(schema.playbackPartyParticipants.rsvpStatus, "maybe"),
              eq(schema.playbackPartyParticipants.rsvpStatus, "invited"),
            ),
          ),
        );
      const recipientIds = participants.map((p) => p.userId);
      if (this.domainEvents && recipientIds.length > 0) {
        void this.domainEvents.publish("playback.party.reminder", {
          partyId: party.id,
          clubId: party.clubId,
          title: party.title,
          recipientUserIds: recipientIds,
          scheduledStartAt: party.scheduledStartAt?.toISOString() ?? null,
        });
      }
      remindersSent += 1;
    }

    const abandonCutoff = new Date(now.getTime() - ABANDONED_PARTY_IDLE_MS);
    const staleParties = await this.db
      .select({ id: schema.playbackParties.id })
      .from(schema.playbackParties)
      .where(
        and(
          eq(schema.playbackParties.status, "active"),
          lte(schema.playbackParties.stateUpdatedAt, abandonCutoff),
        ),
      )
      .limit(100);

    let abandonedEnded = 0;
    for (const stale of staleParties) {
      const activeRecent = await this.db
        .select({ userId: schema.playbackPartyParticipants.userId })
        .from(schema.playbackPartyParticipants)
        .where(
          and(
            eq(schema.playbackPartyParticipants.partyId, stale.id),
            sql`${schema.playbackPartyParticipants.lastSeenAt} > ${abandonCutoff}`,
          ),
        )
        .limit(1);
      if (activeRecent.length > 0) continue;

      await this.db
        .update(schema.playbackParties)
        .set({
          status: "ended",
          endedAt: now,
          playbackState: "paused",
          updatedAt: now,
        })
        .where(eq(schema.playbackParties.id, stale.id));
      this.realtime.closeParty(stale.id, "ended", "abandoned");
      if (this.unifiedRealtime) {
        void this.unifiedRealtime.publishSignal({
          topic: "party",
          eventType: "party.ended",
          entityId: stale.id,
          meta: { status: "ended", reason: "abandoned" },
        });
      }
      abandonedEnded += 1;
    }

    return { remindersSent, abandonedEnded };
  }
}
