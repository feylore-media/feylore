import { and, eq, inArray, isNull, or } from "drizzle-orm";
import type { Database } from "../../db/client.js";
import * as schema from "../../db/schema.js";
import { generateId } from "../../security/crypto.js";
import {
  ForbiddenError,
  NotFoundError,
  ValidationError,
} from "../../../shared/errors.js";
import type { AuthUser } from "../authorization/service.js";
import { PERMISSIONS } from "../../../shared/permissions.js";
import {
  goalCreateSchema,
  goalUpdateSchema,
  type GoalRecord,
  type GoalRuleExpression,
  getGoalMetric,
} from "../../../shared/goals.js";
import {
  aggregateGoalCandidates,
  evaluateCandidate,
  type GoalCandidate,
  type GoalCandidateEvaluation,
  type GoalProgress,
} from "../../../shared/goal-evaluation.js";
import { formatGoalPresentation } from "../../../shared/goal-presentation.js";
import {
  getGoalDimensionDefinition,
  getGoalMetricDefinition,
} from "../../../shared/goal-registry.js";
import {
  isValidIanaTimezone,
  listHistoricalGoalPeriods,
  resolveGoalPeriodWindow,
} from "../../../shared/goal-periods.js";
import { ConsumptionCandidateService } from "../consumption/candidate-service.js";
import type { ContentAudiencePolicyService } from "../audience/policy.js";
import type { DomainEventBus } from "../notifications/events.js";
import type { ActivityService } from "../activity/service.js";
import type { AchievementService } from "../achievements/service.js";

type GoalRow = typeof schema.goals.$inferSelect;

type GoalPublicWithProgress = GoalRecord & { progress: GoalProgress };

export class GoalService {
  private readonly candidates: ConsumptionCandidateService;
  private activity?: ActivityService;
  private achievements?: AchievementService;
  private audiencePolicy?: ContentAudiencePolicyService;
  private events?: DomainEventBus;

  constructor(private readonly db: Database) {
    this.candidates = new ConsumptionCandidateService(db);
  }

  setAudiencePolicy(audiencePolicy: ContentAudiencePolicyService) {
    this.audiencePolicy = audiencePolicy;
  }

  setDomainEvents(events: DomainEventBus) {
    this.events = events;
  }

  setActivityService(activity: ActivityService) {
    this.activity = activity;
  }

  /**
   * Owning-feature bridge for Achievements 1.0: a Goal owns a single
   * `completed` achievement definition, issued when the goal completes.
   * Definitions are created through this service — never through a global
   * admin panel.
   */
  setAchievementService(achievements: AchievementService) {
    this.achievements = achievements;
  }

  private async achievementsEnabled(): Promise<boolean> {
    if (!this.achievements) return false;
    return this.achievements.isEnabled();
  }

  private async defineCompletionAchievement(user: AuthUser, goal: GoalRecord) {
    if (!(await this.achievementsEnabled()) || !this.achievements) return;
    await this.achievements.defineAchievement(user, {
      key: "completed",
      name: goal.title,
      description: goal.description ?? null,
      icon: goal.icon ?? null,
      source: { type: "goal", id: goal.id },
    });
  }

  private async grantCompletionAchievement(goal: GoalRecord) {
    if (!(await this.achievementsEnabled()) || !this.achievements) return;
    try {
      await this.achievements.grantAchievement({
        source: { type: "goal", id: goal.id },
        definitionKey: "completed",
        recipientId: goal.userId,
        reason: { type: "goal.completed", id: goal.id, label: goal.title },
        actorUserId: goal.userId,
      });
    } catch (error) {
      // No active completion definition for this goal: nothing to grant.
      // Legacy goals predate achievements; archived goals stop granting.
      if (error instanceof NotFoundError) return;
      throw error;
    }
  }

  toPublic(row: GoalRow): GoalRecord {
    return {
      id: row.id,
      userId: row.userId,
      title: row.title,
      description: row.description ?? null,
      icon: row.icon ?? null,
      visibility: row.visibility as GoalRecord["visibility"],
      metric: row.metric as GoalRecord["metric"],
      aggregation: (row.aggregation as GoalRecord["aggregation"] | null) ?? {
        kind: "count",
      },
      target: row.target,
      activity: row.activity as GoalRecord["activity"],
      basis: row.basis as GoalRecord["basis"],
      startsAt: row.startsAt ? row.startsAt.toISOString() : null,
      endsAt: row.endsAt ? row.endsAt.toISOString() : null,
      recurrenceKind:
        (row.recurrenceKind as GoalRecord["recurrenceKind"]) ?? "none",
      recurrenceInterval: row.recurrenceInterval ?? 1,
      timezone: row.timezone ?? "UTC",
      countMode: (row.countMode as GoalRecord["countMode"]) ?? "distinct_works",
      goalMode: (row.goalMode as GoalRecord["goalMode"]) ?? "personal",
      federateEnabled: Boolean(row.federateEnabled),
      archivedAt: row.archivedAt ? row.archivedAt.toISOString() : null,
      domains: row.domains ?? [],
      rule: (row.rule as GoalRuleExpression | null) ?? null,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
    };
  }

  async listAccessible(user: AuthUser): Promise<GoalRecord[]> {
    const [owned, participantRows] = await Promise.all([
      this.db
        .select()
        .from(schema.goals)
        .where(
          and(
            eq(schema.goals.userId, user.id),
            isNull(schema.goals.archivedAt),
          ),
        ),
      this.db
        .select({ goalId: schema.goalParticipants.goalId })
        .from(schema.goalParticipants)
        .where(eq(schema.goalParticipants.userId, user.id)),
    ]);

    const participantGoalIds = participantRows.map((r) => r.goalId);
    const joinedGoals =
      participantGoalIds.length > 0
        ? await this.db
            .select()
            .from(schema.goals)
            .where(
              and(
                inArray(schema.goals.id, participantGoalIds),
                isNull(schema.goals.archivedAt),
              ),
            )
        : [];

    const sharedGoals = user.permissions.has(PERMISSIONS.GOALS_READ)
      ? await this.db
          .select()
          .from(schema.goals)
          .where(
            and(
              inArray(schema.goals.visibility, ["app", "followers"]),
              isNull(schema.goals.archivedAt),
            ),
          )
      : [];

    const blocked = this.audiencePolicy
      ? await this.audiencePolicy.loadBlockedUserIds(user.id)
      : new Set<string>();
    const followed = this.audiencePolicy
      ? await this.audiencePolicy.loadFollowedUserIds(user.id)
      : new Set<string>();

    const map = new Map<string, GoalRow>();
    for (const row of [...owned, ...joinedGoals]) {
      map.set(row.id, row);
    }
    for (const row of sharedGoals) {
      if (row.userId === user.id) {
        map.set(row.id, row);
        continue;
      }
      if (blocked.has(row.userId)) continue;
      if (row.visibility === "followers" && !followed.has(row.userId)) continue;
      map.set(row.id, row);
    }

    return [...map.values()].map((row) => this.toPublic(row));
  }

  async listForProfile(
    userId: string,
    viewerOrIsOwner: boolean | string | null,
  ) {
    const rows = await this.db
      .select()
      .from(schema.goals)
      .where(
        and(eq(schema.goals.userId, userId), isNull(schema.goals.archivedAt)),
      );

    const visible: GoalRow[] = [];
    for (const row of rows) {
      if (viewerOrIsOwner === true || viewerOrIsOwner === userId) {
        visible.push(row);
      } else if (viewerOrIsOwner === false || viewerOrIsOwner === null) {
        if (row.visibility === "app") visible.push(row);
      } else if (this.audiencePolicy) {
        const ok = await this.audiencePolicy.canViewRecord({
          viewerUserId: viewerOrIsOwner,
          ownerUserId: userId,
          visibility: row.visibility as GoalRecord["visibility"],
        });
        if (ok) visible.push(row);
      } else if (row.visibility === "app") {
        visible.push(row);
      }
    }

    return Promise.all(
      visible.map(async (row) => {
        const goal = this.toPublic(row);
        const progress = await this.evaluateProgress(goal);
        return {
          id: goal.id,
          title: goal.title,
          description: goal.description,
          visibility: goal.visibility,
          target: progress.target,
          current: progress.current,
          percentage: progress.percentage,
          completed: progress.completed,
          startsAt: goal.startsAt,
          endsAt: goal.endsAt,
          presentation: formatGoalPresentation(goal),
        };
      }),
    );
  }

  async listAccessibleWithProgress(
    user: AuthUser,
  ): Promise<GoalPublicWithProgress[]> {
    const goals = await this.listAccessible(user);
    return Promise.all(
      goals.map(async (goal) => ({
        ...goal,
        progress: await this.evaluateProgress(goal),
      })),
    );
  }

  async getGoal(goalId: string) {
    const row = await this.db.query.goals.findFirst({
      where: eq(schema.goals.id, goalId),
    });
    if (!row) throw new NotFoundError("Goal not found");
    return row;
  }

  async canView(user: AuthUser, goal: GoalRow): Promise<boolean> {
    if (goal.userId === user.id) return true;
    const participant = await this.db.query.goalParticipants.findFirst({
      where: and(
        eq(schema.goalParticipants.goalId, goal.id),
        eq(schema.goalParticipants.userId, user.id),
      ),
      columns: { id: true },
    });
    if (participant) return true;
    if (!user.permissions.has(PERMISSIONS.GOALS_READ)) return false;
    if (this.audiencePolicy) {
      return this.audiencePolicy.canViewRecord({
        viewerUserId: user.id,
        ownerUserId: goal.userId,
        visibility: goal.visibility as GoalRecord["visibility"],
      });
    }
    return goal.visibility === "app";
  }

  async canEdit(user: AuthUser, goal: GoalRow): Promise<boolean> {
    return goal.userId === user.id;
  }

  async requireView(user: AuthUser, goalId: string) {
    const goal = await this.getGoal(goalId);
    if (!(await this.canView(user, goal))) throw new ForbiddenError();
    return goal;
  }

  async evaluateCandidate(
    user: AuthUser,
    goalId: string,
    candidate: GoalCandidate,
  ): Promise<GoalCandidateEvaluation> {
    const goal = await this.requireView(user, goalId);
    return evaluateCandidate(this.toPublic(goal), candidate);
  }

  async listEvaluatedCandidates(user: AuthUser, goalId: string) {
    const goal = await this.requireView(user, goalId);
    const isOwner = goal.userId === user.id;
    if (!isOwner) {
      const participant = await this.db.query.goalParticipants.findFirst({
        where: and(
          eq(schema.goalParticipants.goalId, goal.id),
          eq(schema.goalParticipants.userId, user.id),
        ),
        columns: { id: true },
      });
      if (!participant) {
        throw new ForbiddenError(
          "Only the goal owner or participants can inspect their own evaluated candidates",
        );
      }
    }
    const publicGoal = this.toPublic(goal);
    const window = resolveGoalPeriodWindow(
      {
        startsAt: publicGoal.startsAt,
        endsAt: publicGoal.endsAt,
        recurrenceKind: publicGoal.recurrenceKind ?? "none",
        recurrenceInterval: publicGoal.recurrenceInterval,
        timezone: publicGoal.timezone,
      },
      new Date(),
    );
    // Always scope candidate drill-down strictly to the requesting user's own
    // consumption records so another user's private library titles never leak.
    const candidates = await this.candidates.getCandidates({
      userId: user.id,
      domains: publicGoal.domains,
      activity: publicGoal.basis,
      period: { startsAt: window.startsAt, endsAt: window.endsAt },
    });
    return candidates.map((candidate) => ({
      workType: candidate.workType,
      workId: candidate.workId,
      title: String(candidate.attributes.title ?? "Untitled work"),
      occurredAt: new Date(candidate.occurredAt).toISOString(),
      evaluation: evaluateCandidate(
        {
          domains: publicGoal.domains,
          startsAt: window.startsAt,
          endsAt: window.endsAt,
          rule: publicGoal.rule,
        },
        candidate,
      ),
    }));
  }

  async evaluateProgress(
    goal: GoalRecord,
    options?: {
      referenceDate?: Date;
      skipSideEffects?: boolean;
      periodOverride?: {
        startsAt: string | null;
        endsAt: string | null;
        periodKey: string;
      };
    },
  ): Promise<GoalProgress> {
    const window =
      options?.periodOverride ??
      resolveGoalPeriodWindow(
        {
          startsAt: goal.startsAt,
          endsAt: goal.endsAt,
          recurrenceKind: goal.recurrenceKind,
          recurrenceInterval: goal.recurrenceInterval,
          timezone: goal.timezone,
        },
        options?.referenceDate ?? new Date(),
      );

    const candidates = await this.listCandidates(goal, {
      startsAt: window.startsAt,
      endsAt: window.endsAt,
    });
    const eligible = candidates.filter(
      (candidate) => evaluateCandidate(goal, candidate).eligible,
    );
    const progress = aggregateGoalCandidates(goal, eligible);
    const now = Date.now();
    const periodState =
      window.startsAt && new Date(window.startsAt).getTime() > now
        ? "upcoming"
        : window.endsAt && new Date(window.endsAt).getTime() <= now
          ? "ended"
          : "active";
    const result: GoalProgress = {
      ...progress,
      periodState,
      achievementState: progress.completed ? "completed" : "in_progress",
      milestones: [25, 50, 75, 100],
    };
    if (!options?.skipSideEffects && goal.id !== "draft") {
      await this.recordCrossedMilestones(goal, result, window.periodKey);
      // Grant the owning achievement exactly once when the goal completes.
      // Idempotent: re-evaluation never duplicates the grant.
      if (progress.completed) {
        await this.grantCompletionAchievement(goal);
      }
    }
    return result;
  }

  private async recordCrossedMilestones(
    goal: GoalRecord,
    progress: GoalProgress,
    periodKey: string,
  ) {
    if (progress.current <= 0) return;
    for (const milestone of [25, 50, 75, 100]) {
      if (progress.percentage < milestone) continue;
      const inserted = await this.db
        .insert(schema.goalMilestoneEvents)
        .values({
          id: generateId(),
          goalId: goal.id,
          userId: goal.userId,
          periodKey,
          milestone,
        })
        .onConflictDoNothing()
        .returning({ id: schema.goalMilestoneEvents.id });
      if (inserted.length === 0) continue;

      if (this.activity) {
        await this.activity.record(goal.userId, "goal_milestone", {
          subjectType: "goal",
          subjectId: goal.id,
          payload: { goalId: goal.id, milestone, periodKey, title: goal.title },
        });
      }
      if (this.events) {
        await this.events.publish(
          "goal.milestone",
          {
            goalId: goal.id,
            userId: goal.userId,
            milestone,
            periodKey,
            title: goal.title,
          },
          { actorUserId: goal.userId },
        );
        if (milestone === 100) {
          await this.events.publish(
            "goal.completed",
            {
              goalId: goal.id,
              userId: goal.userId,
              periodKey,
              title: goal.title,
            },
            { actorUserId: goal.userId },
          );
        }
      }
    }
  }

  async preview(user: AuthUser, input: unknown): Promise<GoalProgress> {
    const parsed = goalCreateSchema.parse(input);
    if (!isValidIanaTimezone(parsed.timezone)) {
      throw new ValidationError("Invalid IANA timezone");
    }
    this.validateConfiguration({
      metric: parsed.metric as GoalRecord["metric"],
      aggregation: parsed.aggregation,
      domains: parsed.domains,
      activity: parsed.activity,
      basis: parsed.basis,
    });
    const now = new Date().toISOString();
    return this.evaluateProgress({
      id: "draft",
      userId: user.id,
      title: parsed.title,
      description: parsed.description ?? null,
      icon: parsed.icon ?? null,
      visibility: parsed.visibility,
      metric: parsed.metric as GoalRecord["metric"],
      aggregation: parsed.aggregation,
      target: parsed.target,
      activity: parsed.activity,
      basis: parsed.basis,
      startsAt: parsed.startsAt ?? null,
      endsAt: parsed.endsAt ?? null,
      recurrenceKind: parsed.recurrenceKind ?? "none",
      recurrenceInterval: parsed.recurrenceInterval ?? 1,
      timezone: parsed.timezone ?? "UTC",
      countMode: parsed.countMode ?? "distinct_works",
      goalMode: parsed.goalMode ?? "personal",
      federateEnabled: false,
      archivedAt: null,
      domains: parsed.domains,
      rule: parsed.rule ?? null,
      createdAt: now,
      updatedAt: now,
    });
  }

  private async listCandidates(
    goal: GoalRecord,
    periodOverride?: { startsAt: string | null; endsAt: string | null },
  ): Promise<GoalCandidate[]> {
    const activity = goal.basis;
    const period = periodOverride ?? {
      startsAt: goal.startsAt,
      endsAt: goal.endsAt,
    };
    const metric = getGoalMetricDefinition(goal.metric);
    if (!metric || !metric.supportedActivities.includes(activity)) return [];

    if (goal.goalMode === "collaborative" && goal.id !== "draft") {
      const participants = await this.db
        .select({ userId: schema.goalParticipants.userId })
        .from(schema.goalParticipants)
        .where(eq(schema.goalParticipants.goalId, goal.id));
      const userIds = [
        ...new Set([goal.userId, ...participants.map((p) => p.userId)]),
      ];
      const batches = await Promise.all(
        userIds.map((userId) =>
          this.candidates.getCandidates({
            userId,
            domains: goal.domains,
            activity,
            period,
          }),
        ),
      );
      return batches.flat();
    }

    return this.candidates.getCandidates({
      userId: goal.userId,
      domains: goal.domains,
      activity,
      period,
    });
  }

  async getGoalHistory(user: AuthUser, goalId: string, limit = 6) {
    const row = await this.requireView(user, goalId);
    const goal = this.toPublic(row);
    const periods = listHistoricalGoalPeriods(
      {
        startsAt: goal.startsAt,
        endsAt: goal.endsAt,
        recurrenceKind: goal.recurrenceKind ?? "none",
        recurrenceInterval: goal.recurrenceInterval,
        timezone: goal.timezone,
      },
      limit,
      new Date(),
    );
    return Promise.all(
      periods.map(async (p) => ({
        periodKey: p.periodKey,
        startsAt: p.startsAt,
        endsAt: p.endsAt,
        progress: await this.evaluateProgress(goal, {
          skipSideEffects: true,
          periodOverride: p,
        }),
      })),
    );
  }

  async joinGoal(user: AuthUser, goalId: string) {
    const row = await this.requireView(user, goalId);
    if (row.goalMode === "personal") {
      throw new ValidationError("Personal goals cannot be joined");
    }
    await this.db
      .insert(schema.goalParticipants)
      .values({
        id: generateId(),
        goalId,
        userId: user.id,
        role: row.userId === user.id ? "owner" : "participant",
      })
      .onConflictDoNothing();
    return this.toPublic(row);
  }

  async leaveGoal(user: AuthUser, goalId: string) {
    const row = await this.getGoal(goalId);
    if (row.userId === user.id) {
      throw new ValidationError("Goal owner cannot leave their own goal");
    }
    await this.db
      .delete(schema.goalParticipants)
      .where(
        and(
          eq(schema.goalParticipants.goalId, goalId),
          eq(schema.goalParticipants.userId, user.id),
        ),
      );
    return true;
  }

  private validateConfiguration(input: {
    metric: string;
    aggregation: GoalRecord["aggregation"];
    domains: string[];
    activity: GoalRecord["activity"];
    basis: GoalRecord["basis"];
  }) {
    const definition = getGoalMetricDefinition(input.metric);
    if (!definition) throw new ValidationError("Goal metric is not registered");
    if (input.aggregation.kind === "count_distinct") {
      const dim = getGoalDimensionDefinition(input.aggregation.field);
      if (!dim) {
        throw new ValidationError("Goal distinct dimension is not registered");
      }
    } else if (definition.aggregation !== input.aggregation.kind) {
      throw new ValidationError("Goal aggregation is incompatible with metric");
    }
    if (!definition.supportedActivities.includes(input.basis)) {
      throw new ValidationError("Goal activity is incompatible with metric");
    }
    if (
      input.domains.length > 0 &&
      !input.domains.includes("global") &&
      !input.domains.some((domain) =>
        (definition.supportedDomains as readonly string[]).includes(domain),
      )
    ) {
      throw new ValidationError("Goal domain is incompatible with metric");
    }
  }

  async create(user: AuthUser, input: unknown) {
    const parsed = goalCreateSchema.parse(input);
    if (!isValidIanaTimezone(parsed.timezone)) {
      throw new ValidationError("Invalid IANA timezone");
    }
    const normalized = this.audiencePolicy
      ? this.audiencePolicy.normalizeVisibility(
          parsed.visibility,
          parsed.federateEnabled,
        )
      : {
          visibility: parsed.visibility,
          federateEnabled:
            parsed.visibility === "private"
              ? false
              : Boolean(parsed.federateEnabled),
        };
    const metric = getGoalMetric(parsed.metric);
    if (!metric) throw new ValidationError("Unknown goal metric");
    this.validateConfiguration({
      metric: parsed.metric,
      aggregation: parsed.aggregation,
      domains: parsed.domains,
      activity: parsed.activity,
      basis: parsed.basis,
    });

    if (parsed.domains.length > 0) {
      const allowed = new Set(metric.applicableDomains as readonly string[]);
      const invalid = parsed.domains.filter(
        (domain) => !allowed.has(domain) && domain !== "global",
      );
      if (invalid.length > 0) {
        throw new ValidationError(
          "Goal domain is incompatible with selected metric",
        );
      }
    }

    const id = generateId();
    await this.db.insert(schema.goals).values({
      id,
      userId: user.id,
      title: parsed.title,
      description: parsed.description ?? null,
      icon: parsed.icon ?? null,
      visibility: normalized.visibility,
      metric: parsed.metric,
      aggregation: parsed.aggregation,
      target: parsed.target,
      activity: parsed.activity,
      basis: parsed.basis,
      startsAt: parsed.startsAt ? new Date(parsed.startsAt) : null,
      endsAt: parsed.endsAt ? new Date(parsed.endsAt) : null,
      recurrenceKind: parsed.recurrenceKind ?? "none",
      recurrenceInterval: parsed.recurrenceInterval ?? 1,
      timezone: parsed.timezone ?? "UTC",
      countMode: parsed.countMode ?? "distinct_works",
      goalMode: parsed.goalMode ?? "personal",
      federateEnabled: normalized.federateEnabled,
      domains: parsed.domains,
      rule: parsed.rule ?? null,
    });

    if (parsed.goalMode && parsed.goalMode !== "personal") {
      await this.db
        .insert(schema.goalParticipants)
        .values({
          id: generateId(),
          goalId: id,
          userId: user.id,
          role: "owner",
        })
        .onConflictDoNothing();
    }

    const created = this.toPublic((await this.getGoal(id)) as GoalRow);
    await this.defineCompletionAchievement(user, created);
    return created;
  }

  async update(user: AuthUser, goalId: string, input: unknown) {
    const goal = await this.getGoal(goalId);
    if (!(await this.canEdit(user, goal))) throw new ForbiddenError();

    const parsed = goalUpdateSchema.parse(input);
    if (
      parsed.timezone !== undefined &&
      !isValidIanaTimezone(parsed.timezone)
    ) {
      throw new ValidationError("Invalid IANA timezone");
    }
    const normalized = this.audiencePolicy
      ? this.audiencePolicy.normalizeVisibility(
          (parsed.visibility ?? goal.visibility) as GoalRecord["visibility"],
          parsed.federateEnabled ?? goal.federateEnabled,
        )
      : {
          visibility: (parsed.visibility ??
            goal.visibility) as GoalRecord["visibility"],
          federateEnabled:
            (parsed.visibility ?? goal.visibility) === "private"
              ? false
              : Boolean(parsed.federateEnabled ?? goal.federateEnabled),
        };
    const next = {
      ...goal,
      ...parsed,
      visibility: normalized.visibility,
      federateEnabled: normalized.federateEnabled,
      description: parsed.description ?? goal.description ?? null,
      icon: parsed.icon ?? goal.icon ?? null,
      startsAt:
        parsed.startsAt !== undefined
          ? parsed.startsAt
            ? new Date(parsed.startsAt)
            : null
          : goal.startsAt,
      endsAt:
        parsed.endsAt !== undefined
          ? parsed.endsAt
            ? new Date(parsed.endsAt)
            : null
          : goal.endsAt,
      recurrenceKind: (parsed.recurrenceKind ??
        goal.recurrenceKind ??
        "none") as NonNullable<GoalRecord["recurrenceKind"]>,
      recurrenceInterval:
        parsed.recurrenceInterval ?? goal.recurrenceInterval ?? 1,
      timezone: parsed.timezone ?? goal.timezone ?? "UTC",
      countMode: (parsed.countMode ??
        goal.countMode ??
        "distinct_works") as NonNullable<GoalRecord["countMode"]>,
      goalMode: (parsed.goalMode ?? goal.goalMode ?? "personal") as NonNullable<
        GoalRecord["goalMode"]
      >,
      domains: parsed.domains ?? goal.domains ?? [],
      rule: parsed.rule ?? goal.rule ?? null,
      updatedAt: new Date(),
    };

    if (parsed.metric !== undefined) {
      const metric = getGoalMetric(parsed.metric);
      if (!metric) throw new ValidationError("Unknown goal metric");
      const domains = next.domains ?? goal.domains ?? [];
      const allowed = new Set(metric.applicableDomains as readonly string[]);
      const invalid = domains.filter(
        (domain) => !allowed.has(domain) && domain !== "global",
      );
      if (invalid.length > 0) {
        throw new ValidationError(
          "Goal domain is incompatible with selected metric",
        );
      }
    }

    this.validateConfiguration({
      metric: next.metric,
      aggregation: next.aggregation as GoalRecord["aggregation"],
      domains: next.domains,
      activity: next.activity as GoalRecord["activity"],
      basis: next.basis as GoalRecord["basis"],
    });

    await this.db
      .update(schema.goals)
      .set({
        title: next.title,
        description: next.description,
        icon: next.icon,
        visibility: next.visibility,
        metric: next.metric,
        aggregation: next.aggregation,
        target: next.target,
        activity: next.activity,
        basis: next.basis,
        startsAt: next.startsAt,
        endsAt: next.endsAt,
        recurrenceKind: next.recurrenceKind,
        recurrenceInterval: next.recurrenceInterval,
        timezone: next.timezone,
        countMode: next.countMode,
        goalMode: next.goalMode,
        federateEnabled: next.federateEnabled,
        domains: next.domains,
        rule: next.rule,
        updatedAt: new Date(),
      })
      .where(eq(schema.goals.id, goalId));

    const updated = this.toPublic((await this.getGoal(goalId)) as GoalRow);
    // Keep the owned achievement's source label in sync with the goal title.
    if (
      this.achievements &&
      parsed.title !== undefined &&
      parsed.title !== goal.title &&
      (await this.achievementsEnabled())
    ) {
      await this.achievements.setSourceLabel("goal", goalId, updated.title);
    }
    return updated;
  }

  async listUserCalendarGoals(userId: string) {
    const joined = await this.db
      .select({ goalId: schema.goalParticipants.goalId })
      .from(schema.goalParticipants)
      .where(eq(schema.goalParticipants.userId, userId));
    const joinedIds = joined.map((r) => r.goalId);
    const rows = await this.db
      .select()
      .from(schema.goals)
      .where(
        and(
          isNull(schema.goals.archivedAt),
          joinedIds.length > 0
            ? or(
                eq(schema.goals.userId, userId),
                inArray(schema.goals.id, joinedIds),
              )
            : eq(schema.goals.userId, userId),
        ),
      );
    return rows.map((r) => this.toPublic(r));
  }

  async delete(user: AuthUser, goalId: string) {
    const goal = await this.getGoal(goalId);
    if (!(await this.canEdit(user, goal))) throw new ForbiddenError();
    // Archive (never delete) owned achievements so existing grants survive.
    if (this.achievements && (await this.achievementsEnabled())) {
      await this.achievements.archiveDefinitionsForSource("goal", goalId);
    }
    await this.db.delete(schema.goals).where(eq(schema.goals.id, goalId));
    return true;
  }
}
