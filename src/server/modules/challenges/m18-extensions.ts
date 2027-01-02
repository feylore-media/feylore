import { and, desc, eq, inArray, ne, or } from "drizzle-orm";
import yaml from "yaml";
import type { Database } from "../../db/client.js";
import * as schema from "../../db/schema.js";
import type { AuthUser } from "../authorization/service.js";
import {
  ForbiddenError,
  NotFoundError,
  ValidationError,
} from "../../../shared/errors.js";
import {
  aggregateGoalCandidates,
  evaluateCandidate,
  type GoalCandidate,
  type GoalProgress,
} from "../../../shared/goal-evaluation.js";
import type { GoalRecord } from "../../../shared/goals.js";
import { getGoalMetricDefinition } from "../../../shared/goal-registry.js";
import {
  challengeAssignmentInputSchema,
  challengeManualReportSchema,
  challengeTemplateCreateSchema,
  challengeTemplateUpdateSchema,
  challengeVerifyAssignmentSchema,
  portableChallengeDefinitionSchema,
  type ChallengeCollaborativeSummary,
  type ChallengeExclusivityMode,
  type ChallengeLeaderboardEntry,
  type ChallengeObjective,
  type ChallengeObjectiveAssignment,
  type ChallengeSuggestedWork,
  type ChallengeTemplatePublic,
  type ChallengeTemplateRevisionPublic,
  type ChallengeVerificationStatus,
  type PortableChallengeDefinition,
  type PortableImportPreview,
  type QuestGraphInput,
} from "../../../shared/challenges.js";
import { generateId } from "../../security/crypto.js";
import type {
  CandidateBatchCache,
  ConsumptionCandidateService,
} from "../consumption/candidate-service.js";

type ChallengeRow = typeof schema.challenges.$inferSelect;
type AssignmentRow = typeof schema.challengeObjectiveAssignments.$inferSelect;

export interface EvaluatedObjectiveResult {
  objectiveId: string;
  progress: GoalProgress;
  assignments: ChallengeObjectiveAssignment[];
  suggestions: ChallengeSuggestedWork[];
}

function toAssignmentPublic(
  row: AssignmentRow,
  meta?: { title?: string | null; coverFileId?: string | null },
): ChallengeObjectiveAssignment {
  return {
    id: row.id,
    challengeId: row.challengeId,
    objectiveId: row.objectiveId,
    userId: row.userId,
    workType: row.workType,
    workId: row.workId,
    occurrenceId: row.occurrenceId ?? null,
    pinned: row.pinned,
    verificationStatus: row.verificationStatus as ChallengeVerificationStatus,
    verifiedByUserId: row.verifiedByUserId ?? null,
    provenanceNote: row.provenanceNote ?? null,
    workTitle: meta?.title ?? null,
    coverFileId: meta?.coverFileId ?? null,
    assignedAt: row.assignedAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

/**
 * Deterministic objective evaluation respecting:
 * - Pinned assignments (`pinned = true`)
 * - Manual / organizer-verified assignments (`user_reported`, `organizer_verified`)
 * - Exclusivity mode (`distinct_per_objective` vs `allow_reuse`, D-5)
 * - Automatic qualifying-Work suggestions
 */
export async function evaluateObjectivesWithAssignments(
  db: Database,
  candidatesSvc: ConsumptionCandidateService,
  challenge: ChallengeRow,
  objectives: ChallengeObjective[],
  userId: string,
  batchCache?: CandidateBatchCache,
): Promise<EvaluatedObjectiveResult[]> {
  const period = {
    startsAt: challenge.startsAt.toISOString(),
    endsAt: challenge.endsAt.toISOString(),
  };
  const cache = batchCache ?? candidatesSvc.createBatchCache();
  const referenceDate = new Date(
    Math.min(Date.now(), challenge.endsAt.getTime()),
  );
  const exclusivity = (challenge.exclusivityMode ??
    (challenge.format === "bingo"
      ? "distinct_per_objective"
      : "allow_reuse")) as ChallengeExclusivityMode;

  const assignmentRows =
    objectives.length > 0
      ? await db
          .select()
          .from(schema.challengeObjectiveAssignments)
          .where(
            and(
              eq(
                schema.challengeObjectiveAssignments.challengeId,
                challenge.id,
              ),
              eq(schema.challengeObjectiveAssignments.userId, userId),
            ),
          )
      : [];

  const assignmentsByObjective = new Map<string, AssignmentRow[]>();
  for (const row of assignmentRows) {
    const list = assignmentsByObjective.get(row.objectiveId) ?? [];
    list.push(row);
    assignmentsByObjective.set(row.objectiveId, list);
  }

  // Gather eligible candidates for every objective in sortOrder
  const orderedObjectives = [...objectives].sort(
    (a, b) => a.sortOrder - b.sortOrder,
  );
  const eligibleByObjective = new Map<string, GoalCandidate[]>();

  for (const objective of orderedObjectives) {
    const metric = getGoalMetricDefinition(objective.metric);
    if (!metric || !metric.supportedActivities.includes(objective.basis)) {
      eligibleByObjective.set(objective.id, []);
      continue;
    }
    const candidates = await candidatesSvc.getCandidates(
      {
        userId,
        domains: objective.domains,
        activity: objective.basis,
        period,
      },
      cache,
    );
    const eligible = candidates.filter(
      (candidate) =>
        evaluateCandidate(
          {
            domains: objective.domains,
            startsAt: period.startsAt,
            endsAt: period.endsAt,
            rule: (objective.rule ?? null) as GoalRecord["rule"],
          },
          candidate,
        ).eligible,
    );
    eligibleByObjective.set(objective.id, eligible);
  }

  // Reserve works held by pinned or verified manual assignments first
  const claimedWorks = new Set<string>();
  const pinnedObjectiveIds = new Set<string>();
  if (exclusivity === "distinct_per_objective") {
    for (const obj of orderedObjectives) {
      const rows = assignmentsByObjective.get(obj.id) ?? [];
      for (const row of rows) {
        if (
          row.pinned ||
          row.verificationStatus === "organizer_verified" ||
          (row.verificationStatus === "user_reported" &&
            !obj.requireOrganizerVerification)
        ) {
          claimedWorks.add(`${row.workType}:${row.workId}`);
          pinnedObjectiveIds.add(obj.id);
        }
      }
    }
  }

  const resultsByObjectiveId = new Map<string, EvaluatedObjectiveResult>();

  for (const objective of orderedObjectives) {
    const allEligible = eligibleByObjective.get(objective.id) ?? [];
    const objAssignments = assignmentsByObjective.get(objective.id) ?? [];

    // Verified manual/organizer assignments count toward completion directly
    const verifiedManualCount = objAssignments.filter(
      (a) =>
        a.verificationStatus === "organizer_verified" ||
        (a.verificationStatus === "user_reported" &&
          !objective.requireOrganizerVerification),
    ).length;

    let selectedCandidates: GoalCandidate[];
    if (exclusivity === "distinct_per_objective") {
      // If pinned to specific works, evaluate those pinned works + any remaining
      const pinnedKeys = new Set(
        objAssignments
          .filter((a) => a.pinned)
          .map((a) => `${a.workType}:${a.workId}`),
      );
      if (pinnedKeys.size > 0) {
        selectedCandidates = allEligible.filter((c) =>
          pinnedKeys.has(`${c.workType}:${c.workId}`),
        );
      } else {
        selectedCandidates = [];
        for (const c of allEligible) {
          const wk = `${c.workType}:${c.workId}`;
          if (claimedWorks.has(wk)) continue;
          selectedCandidates.push(c);
          claimedWorks.add(wk);
          if (
            objective.aggregation.kind === "count" &&
            selectedCandidates.length + verifiedManualCount >= objective.target
          ) {
            break;
          }
        }
      }
    } else {
      selectedCandidates = allEligible;
    }

    const baseProgress = aggregateGoalCandidates(
      {
        target: objective.target,
        metric: objective.metric as GoalRecord["metric"],
        aggregation: objective.aggregation as GoalRecord["aggregation"],
      },
      selectedCandidates,
      referenceDate,
    );

    const combinedCurrent =
      objective.aggregation.kind === "count"
        ? baseProgress.current + verifiedManualCount
        : baseProgress.current;
    const percentage =
      objective.target <= 0
        ? 0
        : Math.min(100, Math.round((combinedCurrent / objective.target) * 100));

    const progress: GoalProgress = {
      ...baseProgress,
      current: combinedCurrent,
      percentage,
      completed: objective.target > 0 && combinedCurrent >= objective.target,
    };

    const suggestions: ChallengeSuggestedWork[] = allEligible
      .slice(0, 6)
      .map((c) => ({
        workType: c.workType,
        workId: c.workId,
        title: String(c.attributes.title ?? "Untitled work"),
        coverFileId:
          typeof c.attributes.coverFileId === "string"
            ? c.attributes.coverFileId
            : null,
        occurredAt: new Date(c.occurredAt).toISOString(),
      }));

    const titleByKey = new Map(
      allEligible.map((c) => [
        `${c.workType}:${c.workId}`,
        {
          title: String(c.attributes.title ?? "Assigned item"),
          coverFileId:
            typeof c.attributes.coverFileId === "string"
              ? c.attributes.coverFileId
              : null,
        },
      ]),
    );

    resultsByObjectiveId.set(objective.id, {
      objectiveId: objective.id,
      progress,
      assignments: objAssignments.map((a) =>
        toAssignmentPublic(a, titleByKey.get(`${a.workType}:${a.workId}`)),
      ),
      suggestions,
    });
  }

  return objectives.map((o) => resultsByObjectiveId.get(o.id)!);
}

/** Build a sequential Quest DAG from an existing shared Media Order. */
export async function buildSequentialQuestFromOrder(
  db: Database,
  orderId: string,
): Promise<QuestGraphInput> {
  const order = await db.query.mediaOrders.findFirst({
    where: eq(schema.mediaOrders.id, orderId),
  });
  if (!order) throw new NotFoundError("Order not found");

  const revision = await db.query.mediaOrderRevisions.findFirst({
    where: and(
      eq(schema.mediaOrderRevisions.orderId, orderId),
      eq(
        schema.mediaOrderRevisions.revisionNumber,
        order.currentRevisionNumber,
      ),
    ),
  });
  if (!revision) throw new NotFoundError("Order revision not found");

  const items = await db
    .select()
    .from(schema.mediaOrderRevisionEntries)
    .where(eq(schema.mediaOrderRevisionEntries.revisionId, revision.id));

  const sorted = [...items]
    .filter((i) => i.content?.optional !== true)
    .sort((a, b) => a.position - b.position);

  if (sorted.length === 0) {
    throw new ValidationError("Order has no required entries for a challenge");
  }

  const nodes: QuestGraphInput["nodes"] = [
    {
      key: "start",
      kind: "start",
      label: revision.name,
      optional: false,
      join: "any",
      position: { x: 0, y: 0 },
    },
  ];
  const edges: QuestGraphInput["edges"] = [];
  let prevKey = "start";

  for (let i = 0; i < sorted.length; i++) {
    const item = sorted[i]!;
    const key = `step-${i + 1}`;
    const targetType = item.resolvedSubjectType ?? "book";
    const domain =
      targetType === "book"
        ? "books"
        : targetType === "comic"
          ? "comics"
          : targetType === "audiobook"
            ? "audiobooks"
            : targetType === "movie"
              ? "movies"
              : targetType === "tv_show" || targetType === "tv_episode"
                ? "tv"
                : targetType === "album" || targetType === "track"
                  ? "music"
                  : "books";
    const titleStr =
      typeof item.content?.title === "string" && item.content.title.trim()
        ? item.content.title.trim()
        : `Step ${i + 1}`;

    nodes.push({
      key,
      kind: "objective",
      label: titleStr,
      optional: false,
      join: "all",
      position: { x: (i + 1) * 180, y: 0 },
      objective: {
        metric: "works",
        aggregation: { kind: "count" },
        target: 1,
        activity: "finish",
        basis: "completed",
        domains: [domain],
        allowManualVerification: false,
        requireOrganizerVerification: false,
        ...(item.resolvedSubjectId
          ? {
              rule: {
                type: "predicate" as const,
                field: "title",
                operator: "is_not_empty" as const,
                value: true,
              },
            }
          : {}),
      },
    });
    edges.push({ from: prevKey, to: key });
    prevKey = key;
  }

  nodes.push({
    key: "finish",
    kind: "finish",
    label: "Order Complete",
    optional: false,
    join: "all",
    position: { x: (sorted.length + 1) * 180, y: 0 },
  });
  edges.push({ from: prevKey, to: "finish" });

  return { nodes, edges, styleKey: "default" };
}

export async function assignObjectiveWork(
  db: Database,
  userId: string,
  challenge: ChallengeRow,
  rawInput: unknown,
): Promise<ChallengeObjectiveAssignment> {
  const input = challengeAssignmentInputSchema.parse(rawInput);
  const objective = await db.query.challengeObjectives.findFirst({
    where: and(
      eq(schema.challengeObjectives.id, input.objectiveId),
      eq(schema.challengeObjectives.challengeId, challenge.id),
    ),
  });
  if (!objective) throw new NotFoundError("Challenge objective not found");

  const exclusivity = (challenge.exclusivityMode ??
    (challenge.format === "bingo"
      ? "distinct_per_objective"
      : "allow_reuse")) as ChallengeExclusivityMode;

  if (exclusivity === "distinct_per_objective") {
    const conflict = await db.query.challengeObjectiveAssignments.findFirst({
      where: and(
        eq(schema.challengeObjectiveAssignments.challengeId, challenge.id),
        eq(schema.challengeObjectiveAssignments.userId, userId),
        eq(schema.challengeObjectiveAssignments.workType, input.workType),
        eq(schema.challengeObjectiveAssignments.workId, input.workId),
        ne(schema.challengeObjectiveAssignments.objectiveId, input.objectiveId),
      ),
    });
    if (conflict) {
      throw new ValidationError(
        "This work is already assigned to another objective in this challenge",
      );
    }
  }

  const now = new Date();
  const id = generateId();
  await db
    .insert(schema.challengeObjectiveAssignments)
    .values({
      id,
      challengeId: challenge.id,
      objectiveId: input.objectiveId,
      userId,
      workType: input.workType,
      workId: input.workId,
      occurrenceId: input.occurrenceId ?? null,
      pinned: input.pinned,
      verificationStatus: "auto_verified",
      provenanceNote: input.provenanceNote ?? null,
      assignedAt: now,
      updatedAt: now,
    })
    .onConflictDoUpdate({
      target: [
        schema.challengeObjectiveAssignments.challengeId,
        schema.challengeObjectiveAssignments.userId,
        schema.challengeObjectiveAssignments.objectiveId,
        schema.challengeObjectiveAssignments.workType,
        schema.challengeObjectiveAssignments.workId,
      ],
      set: {
        pinned: input.pinned,
        occurrenceId: input.occurrenceId ?? null,
        provenanceNote: input.provenanceNote ?? null,
        updatedAt: now,
      },
    });

  const saved = await db.query.challengeObjectiveAssignments.findFirst({
    where: and(
      eq(schema.challengeObjectiveAssignments.challengeId, challenge.id),
      eq(schema.challengeObjectiveAssignments.userId, userId),
      eq(schema.challengeObjectiveAssignments.objectiveId, input.objectiveId),
      eq(schema.challengeObjectiveAssignments.workType, input.workType),
      eq(schema.challengeObjectiveAssignments.workId, input.workId),
    ),
  });
  return toAssignmentPublic(saved!);
}

export async function removeObjectiveAssignment(
  db: Database,
  userId: string,
  challengeId: string,
  assignmentId: string,
): Promise<void> {
  const existing = await db.query.challengeObjectiveAssignments.findFirst({
    where: and(
      eq(schema.challengeObjectiveAssignments.id, assignmentId),
      eq(schema.challengeObjectiveAssignments.challengeId, challengeId),
      eq(schema.challengeObjectiveAssignments.userId, userId),
    ),
  });
  if (!existing) throw new NotFoundError("Objective assignment not found");
  await db
    .delete(schema.challengeObjectiveAssignments)
    .where(eq(schema.challengeObjectiveAssignments.id, assignmentId));
}

export async function reportManualObjective(
  db: Database,
  userId: string,
  challenge: ChallengeRow,
  rawInput: unknown,
): Promise<ChallengeObjectiveAssignment> {
  const input = challengeManualReportSchema.parse(rawInput);
  const objective = await db.query.challengeObjectives.findFirst({
    where: and(
      eq(schema.challengeObjectives.id, input.objectiveId),
      eq(schema.challengeObjectives.challengeId, challenge.id),
    ),
  });
  if (!objective) throw new NotFoundError("Challenge objective not found");
  if (!objective.allowManualVerification) {
    throw new ForbiddenError(
      "Manual completion reporting is not enabled for this objective",
    );
  }

  const verificationStatus: ChallengeVerificationStatus =
    objective.requireOrganizerVerification ? "pending_review" : "user_reported";
  const workId = input.workId ?? `manual:${generateId()}`;
  const now = new Date();
  const id = generateId();
  await db.insert(schema.challengeObjectiveAssignments).values({
    id,
    challengeId: challenge.id,
    objectiveId: input.objectiveId,
    userId,
    workType: input.workType,
    workId,
    pinned: true,
    verificationStatus,
    provenanceNote: input.provenanceNote ?? null,
    assignedAt: now,
    updatedAt: now,
  });

  const saved = await db.query.challengeObjectiveAssignments.findFirst({
    where: eq(schema.challengeObjectiveAssignments.id, id),
  });
  return toAssignmentPublic(saved!);
}

export async function verifyObjectiveAssignment(
  db: Database,
  organizerId: string,
  challengeId: string,
  assignmentId: string,
  rawInput: unknown,
): Promise<ChallengeObjectiveAssignment> {
  const input = challengeVerifyAssignmentSchema.parse(rawInput);
  const existing = await db.query.challengeObjectiveAssignments.findFirst({
    where: and(
      eq(schema.challengeObjectiveAssignments.id, assignmentId),
      eq(schema.challengeObjectiveAssignments.challengeId, challengeId),
    ),
  });
  if (!existing) throw new NotFoundError("Objective assignment not found");

  if (!input.approved) {
    await db
      .delete(schema.challengeObjectiveAssignments)
      .where(eq(schema.challengeObjectiveAssignments.id, assignmentId));
    return {
      ...toAssignmentPublic(existing),
      verificationStatus: "pending_review",
      provenanceNote: input.provenanceNote ?? "Rejected by organizer",
    };
  }

  await db
    .update(schema.challengeObjectiveAssignments)
    .set({
      verificationStatus: "organizer_verified",
      verifiedByUserId: organizerId,
      provenanceNote: input.provenanceNote ?? existing.provenanceNote,
      updatedAt: new Date(),
    })
    .where(eq(schema.challengeObjectiveAssignments.id, assignmentId));

  const updated = await db.query.challengeObjectiveAssignments.findFirst({
    where: eq(schema.challengeObjectiveAssignments.id, assignmentId),
  });
  return toAssignmentPublic(updated!);
}

export async function computeCollaborativeSummary(
  db: Database,
  candidatesSvc: ConsumptionCandidateService,
  challenge: ChallengeRow,
  objectives: ChallengeObjective[],
): Promise<ChallengeCollaborativeSummary> {
  const participants = await db
    .select({ userId: schema.challengeParticipants.userId })
    .from(schema.challengeParticipants)
    .where(
      and(
        eq(schema.challengeParticipants.challengeId, challenge.id),
        ne(schema.challengeParticipants.state, "left"),
      ),
    );
  const totalTarget = objectives.reduce((acc, o) => acc + o.target, 0);
  if (participants.length === 0 || totalTarget === 0) {
    return {
      current: 0,
      target: totalTarget,
      percentage: 0,
      completed: false,
      contributorCount: 0,
    };
  }

  let collectiveCurrent = 0;
  let contributors = 0;
  for (const p of participants) {
    const evals = await evaluateObjectivesWithAssignments(
      db,
      candidatesSvc,
      challenge,
      objectives,
      p.userId,
    );
    const sum = evals.reduce((acc, e) => acc + e.progress.current, 0);
    if (sum > 0) contributors += 1;
    collectiveCurrent += sum;
  }

  const percentage = Math.min(
    100,
    Math.round((collectiveCurrent / totalTarget) * 100),
  );
  return {
    current: collectiveCurrent,
    target: totalTarget,
    percentage,
    completed: collectiveCurrent >= totalTarget,
    contributorCount: contributors,
  };
}

export async function getChallengeLeaderboard(
  db: Database,
  candidatesSvc: ConsumptionCandidateService,
  viewerId: string,
  challenge: ChallengeRow,
  objectives: ChallengeObjective[],
): Promise<ChallengeLeaderboardEntry[]> {
  if (!challenge.competitionEnabled) return [];

  const blocks = await db
    .select({
      blocker: schema.userBlocks.blockerUserId,
      blocked: schema.userBlocks.blockedUserId,
    })
    .from(schema.userBlocks)
    .where(
      or(
        eq(schema.userBlocks.blockerUserId, viewerId),
        eq(schema.userBlocks.blockedUserId, viewerId),
      ),
    );
  const blockedIds = new Set<string>();
  for (const b of blocks) {
    if (b.blocker !== viewerId) blockedIds.add(b.blocker);
    if (b.blocked !== viewerId) blockedIds.add(b.blocked);
  }

  const rows = await db
    .select({
      participant: schema.challengeParticipants,
      user: {
        id: schema.users.id,
        displayName: schema.users.displayName,
        discriminator: schema.users.discriminator,
        profileHandle: schema.users.profileHandle,
        avatarFileId: schema.users.avatarFileId,
      },
    })
    .from(schema.challengeParticipants)
    .innerJoin(
      schema.users,
      eq(schema.challengeParticipants.userId, schema.users.id),
    )
    .where(
      and(
        eq(schema.challengeParticipants.challengeId, challenge.id),
        ne(schema.challengeParticipants.state, "left"),
        eq(schema.challengeParticipants.leaderboardOptIn, true),
      ),
    );

  const visibleRows = rows.filter((r) => !blockedIds.has(r.user.id));
  const totalObjectives = objectives.length;

  const entries: Array<Omit<ChallengeLeaderboardEntry, "rank">> = [];
  for (const r of visibleRows) {
    const evals = await evaluateObjectivesWithAssignments(
      db,
      candidatesSvc,
      challenge,
      objectives,
      r.user.id,
    );
    const completedObjectives = evals.filter(
      (e) => e.progress.completed,
    ).length;
    const pct =
      totalObjectives > 0
        ? Math.round(
            evals.reduce((acc, e) => acc + e.progress.percentage, 0) /
              totalObjectives,
          )
        : 0;
    entries.push({
      userId: r.user.id,
      displayName: r.user.displayName,
      discriminator: r.user.discriminator,
      profileHandle: r.user.profileHandle,
      avatarFileId: r.user.avatarFileId,
      teamName: r.participant.teamName ?? null,
      completedObjectives,
      totalObjectives,
      percentage: pct,
      completed: r.participant.state === "completed",
      completedAt: r.participant.completedAt?.toISOString() ?? null,
    });
  }

  entries.sort((a, b) => {
    if (b.completedObjectives !== a.completedObjectives) {
      return b.completedObjectives - a.completedObjectives;
    }
    if (b.percentage !== a.percentage) return b.percentage - a.percentage;
    if (a.completedAt && b.completedAt) {
      return +new Date(a.completedAt) - +new Date(b.completedAt);
    }
    return a.displayName.localeCompare(b.displayName);
  });

  // Assign dense/competition tie ranks
  let lastScoreKey = "";
  let currentRank = 0;
  return entries.map((entry, idx) => {
    const scoreKey = `${entry.completedObjectives}:${entry.percentage}`;
    if (scoreKey !== lastScoreKey) {
      currentRank = idx + 1;
      lastScoreKey = scoreKey;
    }
    return { rank: currentRank, ...entry };
  });
}

// ------------------------------------------------------------------
// Templates, Revisioning & YAML/JSON Portability (Wave 18.2)
// ------------------------------------------------------------------

function toTemplatePublic(
  row: typeof schema.challengeTemplates.$inferSelect,
): ChallengeTemplatePublic {
  return {
    id: row.id,
    creatorUserId: row.creatorUserId,
    slug: row.slug,
    title: row.title,
    description: row.description ?? null,
    format: row.format as ChallengeTemplatePublic["format"],
    visibility: row.visibility as ChallengeTemplatePublic["visibility"],
    currentRevision: row.currentRevision,
    definition: portableChallengeDefinitionSchema.parse(row.definitionJson),
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

export async function createChallengeTemplate(
  db: Database,
  user: AuthUser,
  rawInput: unknown,
): Promise<ChallengeTemplatePublic> {
  const input = challengeTemplateCreateSchema.parse(rawInput);
  const id = generateId();
  const baseSlug =
    input.title
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 60) || "challenge-template";
  const slug = `${baseSlug}-${id.slice(0, 8)}`;
  const now = new Date();

  await db.transaction(async (tx) => {
    await tx.insert(schema.challengeTemplates).values({
      id,
      creatorUserId: user.id,
      slug,
      title: input.title,
      description: input.description ?? null,
      format: input.definition.format,
      visibility: input.visibility,
      currentRevision: 1,
      definitionJson: input.definition as unknown as Record<string, unknown>,
      createdAt: now,
      updatedAt: now,
    });
    await tx.insert(schema.challengeTemplateRevisions).values({
      id: generateId(),
      templateId: id,
      revision: 1,
      changelog: "Initial revision",
      definitionJson: input.definition as unknown as Record<string, unknown>,
      createdByUserId: user.id,
      createdAt: now,
    });
  });

  const row = await db.query.challengeTemplates.findFirst({
    where: eq(schema.challengeTemplates.id, id),
  });
  return toTemplatePublic(row!);
}

export async function updateChallengeTemplate(
  db: Database,
  user: AuthUser,
  templateId: string,
  rawInput: unknown,
): Promise<ChallengeTemplatePublic> {
  const existing = await db.query.challengeTemplates.findFirst({
    where: eq(schema.challengeTemplates.id, templateId),
  });
  if (!existing) throw new NotFoundError("Challenge template not found");
  if (existing.creatorUserId !== user.id) {
    throw new ForbiddenError("Only the template creator can update it");
  }

  const input = challengeTemplateUpdateSchema.parse(rawInput);
  const nextRevision = input.definition
    ? existing.currentRevision + 1
    : existing.currentRevision;
  const now = new Date();

  await db.transaction(async (tx) => {
    await tx
      .update(schema.challengeTemplates)
      .set({
        ...(input.title !== undefined ? { title: input.title } : {}),
        ...(input.description !== undefined
          ? { description: input.description }
          : {}),
        ...(input.visibility !== undefined
          ? { visibility: input.visibility }
          : {}),
        ...(input.definition !== undefined
          ? {
              format: input.definition.format,
              definitionJson: input.definition as unknown as Record<
                string,
                unknown
              >,
              currentRevision: nextRevision,
            }
          : {}),
        updatedAt: now,
      })
      .where(eq(schema.challengeTemplates.id, templateId));

    if (input.definition) {
      await tx.insert(schema.challengeTemplateRevisions).values({
        id: generateId(),
        templateId,
        revision: nextRevision,
        changelog: input.changelog ?? `Revision ${nextRevision}`,
        definitionJson: input.definition as unknown as Record<string, unknown>,
        createdByUserId: user.id,
        createdAt: now,
      });
    }
  });

  const updated = await db.query.challengeTemplates.findFirst({
    where: eq(schema.challengeTemplates.id, templateId),
  });
  return toTemplatePublic(updated!);
}

export async function listChallengeTemplates(
  db: Database,
  viewerId: string,
): Promise<ChallengeTemplatePublic[]> {
  const rows = await db
    .select()
    .from(schema.challengeTemplates)
    .where(
      or(
        eq(schema.challengeTemplates.creatorUserId, viewerId),
        inArray(schema.challengeTemplates.visibility, ["app", "public"]),
      ),
    )
    .orderBy(desc(schema.challengeTemplates.updatedAt));
  return rows.map(toTemplatePublic);
}

export async function listTemplateRevisions(
  db: Database,
  viewerId: string,
  templateId: string,
): Promise<ChallengeTemplateRevisionPublic[]> {
  const tpl = await db.query.challengeTemplates.findFirst({
    where: eq(schema.challengeTemplates.id, templateId),
  });
  if (!tpl) throw new NotFoundError("Challenge template not found");
  if (tpl.visibility === "private" && tpl.creatorUserId !== viewerId) {
    throw new ForbiddenError();
  }
  const rows = await db
    .select()
    .from(schema.challengeTemplateRevisions)
    .where(eq(schema.challengeTemplateRevisions.templateId, templateId))
    .orderBy(desc(schema.challengeTemplateRevisions.revision));

  return rows.map((r) => ({
    id: r.id,
    templateId: r.templateId,
    revision: r.revision,
    changelog: r.changelog ?? null,
    definition: portableChallengeDefinitionSchema.parse(r.definitionJson),
    createdByUserId: r.createdByUserId ?? null,
    createdAt: r.createdAt.toISOString(),
  }));
}

export function exportChallengeAsPortable(
  challenge: ChallengeRow,
  objectives: ChallengeObjective[],
  board: {
    size: 3 | 4 | 5;
    victory: "line" | "n_lines" | "blackout";
    victoryLines: number | null;
    styleKey: string;
    squares: Array<{
      position: number;
      label: string;
      freeSpace: boolean;
      objective?: ChallengeObjective | null;
    }>;
  } | null,
  quest: {
    styleKey: string;
    nodes: Array<{
      key: string;
      kind: "start" | "objective" | "junction" | "finish";
      label: string;
      optional: boolean;
      join: "any" | "all";
      x: number;
      y: number;
      objective?: ChallengeObjective | null;
    }>;
    edges: Array<{ fromKey: string; toKey: string }>;
  } | null,
  format: "yaml" | "json",
): { content: string; definition: PortableChallengeDefinition } {
  const durationDays = Math.max(
    1,
    Math.min(
      3650,
      Math.round(
        (challenge.endsAt.getTime() - challenge.startsAt.getTime()) /
          86_400_000,
      ),
    ),
  );
  const stripObj = (o: ChallengeObjective) => ({
    metric: o.metric,
    aggregation: o.aggregation,
    target: o.target,
    activity: o.activity,
    basis: o.basis,
    domains: o.domains,
    ...(o.rule ? { rule: o.rule } : {}),
    allowManualVerification: Boolean(o.allowManualVerification),
    requireOrganizerVerification: Boolean(o.requireOrganizerVerification),
  });

  const definition: PortableChallengeDefinition = {
    schemaVersion: 1,
    title: challenge.title,
    description: challenge.description ?? null,
    format: challenge.format as PortableChallengeDefinition["format"],
    participationMode: (challenge.participationMode ??
      "shared_individual") as PortableChallengeDefinition["participationMode"],
    exclusivityMode: (challenge.exclusivityMode ??
      (challenge.format === "bingo"
        ? "distinct_per_objective"
        : "allow_reuse")) as PortableChallengeDefinition["exclusivityMode"],
    durationDays,
    objectives: challenge.format === "simple" ? objectives.map(stripObj) : [],
    ...(challenge.format === "bingo" && board
      ? {
          board: {
            size: board.size,
            victory: board.victory,
            ...(board.victory === "n_lines" && board.victoryLines != null
              ? { victoryLines: board.victoryLines }
              : {}),
            styleKey: board.styleKey,
            squares: board.squares.map((sq) => ({
              position: sq.position,
              label: sq.label,
              freeSpace: sq.freeSpace,
              ...(sq.objective ? { objective: stripObj(sq.objective) } : {}),
            })),
          },
        }
      : {}),
    ...(challenge.format === "quest" && quest
      ? {
          quest: {
            styleKey: quest.styleKey,
            nodes: quest.nodes.map((n) => ({
              key: n.key,
              kind: n.kind,
              label: n.label,
              optional: n.optional,
              join: n.join,
              position: { x: n.x, y: n.y },
              ...(n.objective ? { objective: stripObj(n.objective) } : {}),
            })),
            edges: quest.edges.map((e) => ({ from: e.fromKey, to: e.toKey })),
          },
        }
      : {}),
    mediaRefs: [],
  };

  const content =
    format === "yaml"
      ? yaml.stringify(definition)
      : JSON.stringify(definition, null, 2);

  return { content, definition };
}

export async function previewPortableChallengeImport(
  db: Database,
  rawText: string,
): Promise<PortableImportPreview> {
  let rawObj: unknown;
  try {
    const trimmed = rawText.trim();
    rawObj = trimmed.startsWith("{")
      ? JSON.parse(trimmed)
      : yaml.parse(trimmed);
  } catch (err) {
    return {
      valid: false,
      errors: [err instanceof Error ? err.message : "Invalid YAML/JSON syntax"],
      definition: null,
      resolvedRefs: [],
    };
  }

  const parsed = portableChallengeDefinitionSchema.safeParse(rawObj);
  if (!parsed.success) {
    return {
      valid: false,
      errors: parsed.error.issues.map(
        (i) => `${i.path.join(".") || "root"}: ${i.message}`,
      ),
      definition: null,
      resolvedRefs: [],
    };
  }

  const resolvedRefs: PortableImportPreview["resolvedRefs"] = [];
  for (const ref of parsed.data.mediaRefs) {
    let matchedWorkId: string | null = null;
    if (ref.workType === "book" && ref.slug) {
      const b = await db.query.books.findFirst({
        where: eq(schema.books.slug, ref.slug),
        columns: { id: true },
      });
      if (b) matchedWorkId = b.id;
    } else if (ref.workType === "movie" && ref.slug) {
      const m = await db.query.movies.findFirst({
        where: eq(schema.movies.slug, ref.slug),
        columns: { id: true },
      });
      if (m) matchedWorkId = m.id;
    }
    resolvedRefs.push({
      workType: ref.workType,
      title: ref.title,
      matchedWorkId,
      status: matchedWorkId ? "resolved" : "unresolved",
    });
  }

  return {
    valid: true,
    errors: [],
    definition: parsed.data,
    resolvedRefs,
  };
}
