import { and, eq, or } from "drizzle-orm";
import type { Database } from "../../db/client.js";
import * as schema from "../../db/schema.js";
import type { AuthUser } from "../authorization/service.js";
import type { ContentAudiencePolicyService } from "../audience/policy.js";
import { PERMISSIONS } from "../../../shared/permissions.js";
import {
  ForbiddenError,
  NotFoundError,
  ValidationError,
} from "../../../shared/errors.js";

/**
 * Feature-owned source guard. Each source type (goal, club, challenge,
 * system) registers one so the AchievementService can enforce ownership and
 * source visibility without knowing feature internals.
 */
export interface AchievementSourceGuard {
  assertCanManage(actor: AuthUser, sourceId: string): Promise<void>;
  resolveSourceLabel(sourceId: string): Promise<string | null>;
  canViewerSeeSource(viewer: AuthUser, sourceId: string): Promise<boolean>;
}

export class UnknownAchievementSourceError extends ValidationError {
  constructor(sourceType: string) {
    super(`Unknown achievement source type "${sourceType}"`);
  }
}

async function isBlockedEitherWay(
  db: Database,
  userA: string,
  userB: string,
): Promise<boolean> {
  if (userA === userB) return false;
  const row = await db.query.userBlocks.findFirst({
    where: or(
      and(
        eq(schema.userBlocks.blockerUserId, userA),
        eq(schema.userBlocks.blockedUserId, userB),
      ),
      and(
        eq(schema.userBlocks.blockerUserId, userB),
        eq(schema.userBlocks.blockedUserId, userA),
      ),
    ),
    columns: { blockerUserId: true },
  });
  return Boolean(row);
}

function requireGoalRow(
  row: typeof schema.goals.$inferSelect | undefined,
): typeof schema.goals.$inferSelect {
  if (!row) throw new NotFoundError("Goal not found");
  return row;
}

/** System achievements originate from Feylore itself (administered). */
export function createSystemAchievementGuard(): AchievementSourceGuard {
  return {
    async assertCanManage(actor: AuthUser) {
      if (!actor.permissions.has(PERMISSIONS.SYSTEM_SETTINGS_WRITE)) {
        throw new ForbiddenError();
      }
    },
    async resolveSourceLabel() {
      return "Feylore";
    },
    async canViewerSeeSource() {
      // System achievements carry no source-membership signal.
      return true;
    },
  };
}

/** Goal-owned achievements: owner manages; honors followers, participants, and user_blocks. */
export function createGoalAchievementGuard(
  db: Database,
  audiencePolicy?: ContentAudiencePolicyService,
): AchievementSourceGuard {
  async function findGoal(sourceId: string) {
    return db.query.goals.findFirst({
      where: eq(schema.goals.id, sourceId),
    });
  }

  return {
    async assertCanManage(actor: AuthUser, sourceId: string) {
      const goal = requireGoalRow(await findGoal(sourceId));
      if (goal.userId !== actor.id) throw new ForbiddenError();
    },
    async resolveSourceLabel(sourceId: string) {
      const goal = await findGoal(sourceId);
      return goal ? goal.title : null;
    },
    async canViewerSeeSource(viewer: AuthUser, sourceId: string) {
      const goal = await findGoal(sourceId);
      if (!goal) return false;
      if (goal.userId === viewer.id) return true;
      if (await isBlockedEitherWay(db, viewer.id, goal.userId)) return false;

      const participant = await db.query.goalParticipants.findFirst({
        where: and(
          eq(schema.goalParticipants.goalId, goal.id),
          eq(schema.goalParticipants.userId, viewer.id),
        ),
        columns: { id: true },
      });
      if (participant) return true;

      if (!viewer.permissions.has(PERMISSIONS.GOALS_READ)) return false;
      if (audiencePolicy) {
        return audiencePolicy.canViewRecord({
          viewerUserId: viewer.id,
          ownerUserId: goal.userId,
          visibility: goal.visibility as "private" | "followers" | "app",
        });
      }
      if (goal.visibility === "followers") {
        const follow = await db.query.userFollows.findFirst({
          where: and(
            eq(schema.userFollows.followerUserId, viewer.id),
            eq(schema.userFollows.followedUserId, goal.userId),
          ),
          columns: { followerUserId: true },
        });
        return Boolean(follow);
      }
      return goal.visibility === "app";
    },
  };
}

/** Club-owned achievements: club owner/moderators manage; members or public viewers can see. */
export function createClubAchievementGuard(
  db: Database,
): AchievementSourceGuard {
  async function findClub(sourceId: string) {
    return db.query.clubs.findFirst({
      where: eq(schema.clubs.id, sourceId),
    });
  }

  async function isClubMember(clubId: string, userId: string) {
    const row = await db.query.clubMembers.findFirst({
      where: and(
        eq(schema.clubMembers.clubId, clubId),
        eq(schema.clubMembers.userId, userId),
      ),
      columns: { role: true },
    });
    return row ?? null;
  }

  return {
    async assertCanManage(actor: AuthUser, sourceId: string) {
      const club = await findClub(sourceId);
      if (!club) throw new NotFoundError("Club not found");
      if (club.ownerUserId === actor.id) return;
      const membership = await isClubMember(club.id, actor.id);
      if (membership?.role === "owner" || membership?.role === "moderator") {
        return;
      }
      throw new ForbiddenError();
    },
    async resolveSourceLabel(sourceId: string) {
      const club = await findClub(sourceId);
      return club ? club.name : null;
    },
    async canViewerSeeSource(viewer: AuthUser, sourceId: string) {
      const club = await findClub(sourceId);
      if (!club) return false;
      if (club.ownerUserId === viewer.id) return true;
      const membership = await isClubMember(club.id, viewer.id);
      if (membership) return true;
      if (
        club.ownerUserId &&
        (await isBlockedEitherWay(db, viewer.id, club.ownerUserId))
      ) {
        return false;
      }
      return (
        club.visibility === "public" &&
        viewer.permissions.has(PERMISSIONS.CLUBS_READ)
      );
    },
  };
}

/** Challenge-owned achievements: creator or club moderators manage them. */
export function createChallengeAchievementGuard(
  db: Database,
): AchievementSourceGuard {
  async function findChallenge(sourceId: string) {
    return db.query.challenges.findFirst({
      where: eq(schema.challenges.id, sourceId),
    });
  }

  async function isParticipant(challengeId: string, userId: string) {
    const row = await db.query.challengeParticipants.findFirst({
      where: and(
        eq(schema.challengeParticipants.challengeId, challengeId),
        eq(schema.challengeParticipants.userId, userId),
      ),
    });
    return Boolean(row && row.state !== "left");
  }

  async function isClubMember(clubId: string, userId: string) {
    const row = await db.query.clubMembers.findFirst({
      where: and(
        eq(schema.clubMembers.clubId, clubId),
        eq(schema.clubMembers.userId, userId),
      ),
    });
    return Boolean(row);
  }

  async function isClubModerator(clubId: string, userId: string) {
    const row = await db.query.clubMembers.findFirst({
      where: and(
        eq(schema.clubMembers.clubId, clubId),
        eq(schema.clubMembers.userId, userId),
      ),
    });
    if (row?.role === "moderator" || row?.role === "owner") return true;
    const club = await db.query.clubs.findFirst({
      where: eq(schema.clubs.id, clubId),
    });
    return club?.ownerUserId === userId;
  }

  return {
    async assertCanManage(actor: AuthUser, sourceId: string) {
      const challenge = await findChallenge(sourceId);
      if (!challenge) throw new NotFoundError("Challenge not found");
      if (challenge.creatorUserId && challenge.creatorUserId === actor.id) {
        return;
      }
      if (
        challenge.clubId &&
        (await isClubModerator(challenge.clubId, actor.id))
      ) {
        return;
      }
      throw new ForbiddenError();
    },
    async resolveSourceLabel(sourceId: string) {
      const challenge = await findChallenge(sourceId);
      return challenge ? challenge.title : null;
    },
    async canViewerSeeSource(viewer: AuthUser, sourceId: string) {
      const challenge = await findChallenge(sourceId);
      if (!challenge) return false;
      if (challenge.creatorUserId && challenge.creatorUserId === viewer.id) {
        return true;
      }
      if (
        challenge.creatorUserId &&
        (await isBlockedEitherWay(db, viewer.id, challenge.creatorUserId))
      ) {
        return false;
      }
      if (await isParticipant(challenge.id, viewer.id)) return true;
      if (challenge.clubId) {
        return isClubMember(challenge.clubId, viewer.id);
      }
      return (
        challenge.visibility === "public" &&
        viewer.permissions.has(PERMISSIONS.CHALLENGES_READ)
      );
    },
  };
}
