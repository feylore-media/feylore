import { eq } from "drizzle-orm";
import type { Database } from "../../../db/client.js";
import * as schema from "../../../db/schema.js";
import { NOTIFICATION_TYPES } from "../../../../shared/notifications.js";
import type { DomainEvent } from "../events.js";
import type { NotificationDraft, NotificationSource } from "../sources.js";

interface GoalMilestonePayload {
  goalId?: unknown;
  userId?: unknown;
  milestone?: unknown;
  title?: unknown;
}

export class GoalMilestoneSource implements NotificationSource {
  readonly eventType = "goal.milestone";

  constructor(private readonly db: Database) {}

  async resolve(event: DomainEvent): Promise<NotificationDraft[]> {
    const payload = event.payload as GoalMilestonePayload;
    const goalId = typeof payload.goalId === "string" ? payload.goalId : null;
    const userId = typeof payload.userId === "string" ? payload.userId : null;
    const milestone =
      typeof payload.milestone === "number" ? payload.milestone : null;
    if (!goalId || !userId || milestone === null) return [];
    let title =
      typeof payload.title === "string" && payload.title
        ? `"${payload.title}"`
        : "your goal";
    const goal = await this.db.query.goals.findFirst({
      where: eq(schema.goals.id, goalId),
      columns: { title: true },
    });
    if (goal?.title) title = `"${goal.title}"`;
    return [
      {
        recipient: { kind: "users", userIds: [userId] },
        type: NOTIFICATION_TYPES.GOAL_MILESTONE,
        title: `You reached ${milestone}% on ${title}`,
        href: `/goals/${goalId}`,
        actorUserId: event.actorUserId,
        subjectType: "goal",
        subjectId: goalId,
        payload: { goalId, userId, milestone },
        aggregateKey: `goal-milestone:${goalId}:${milestone}`,
      },
    ];
  }
}

export class GoalCompletedSource implements NotificationSource {
  readonly eventType = "goal.completed";

  async resolve(event: DomainEvent): Promise<NotificationDraft[]> {
    const payload = event.payload as GoalMilestonePayload;
    const goalId = typeof payload.goalId === "string" ? payload.goalId : null;
    const userId = typeof payload.userId === "string" ? payload.userId : null;
    if (!goalId || !userId) return [];
    const title =
      typeof payload.title === "string" && payload.title
        ? `"${payload.title}"`
        : "your goal";
    return [
      {
        recipient: { kind: "users", userIds: [userId] },
        type: NOTIFICATION_TYPES.GOAL_COMPLETED,
        title: `Goal completed: ${title}`,
        href: `/goals/${goalId}`,
        actorUserId: event.actorUserId,
        subjectType: "goal",
        subjectId: goalId,
        payload: { goalId, userId },
        aggregateKey: `goal-completed:${goalId}`,
      },
    ];
  }
}
