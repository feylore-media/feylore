import { eq, and, desc } from "drizzle-orm";
import type { Database } from "../../db/client.js";
import * as schema from "../../db/schema.js";
import { generateId } from "../../security/crypto.js";
import { ValidationError } from "../../../shared/errors.js";
import type { ReadingActivityCreateResult } from "../../../shared/reading-activity.js";
import { readingLocatorSchema } from "../../../shared/reading-progress.js";
import type { ReadingProgressService } from "../reading-progress/service.js";
import type { ReadingSessionService } from "../reading-sessions/service.js";
import type { ReadingSessionPolicy } from "../reading-sessions/policy.js";
import { validateActivityDuration } from "./validate-duration.js";
import type { StatsFactRecorder } from "../stats/facts.js";
import { resolveWorkFromRepresentation } from "../reading-progress/resolve-work.js";

export class ReadingActivityService {
  constructor(
    private readonly db: Database,
    private readonly progress: ReadingProgressService,
    private readonly sessions: ReadingSessionService,
    private readonly policy: ReadingSessionPolicy,
    private readonly statsRecorder?: StatsFactRecorder,
  ) {}

  async recordActivity(
    userId: string,
    representationId: string,
    input: {
      locator: Parameters<typeof readingLocatorSchema.parse>[0];
      startedAt?: string;
      duration: number;
      deviceId?: string;
      clientId?: string;
      idempotencyKey?: string;
      visibility?: "active" | "hidden" | "background";
    },
  ): Promise<ReadingActivityCreateResult> {
    await this.progress.ensureRepresentationAccess(userId, representationId);

    if (input.idempotencyKey) {
      const existing = await this.db
        .select({
          interval: schema.consumptionSessionIntervals,
          session: schema.consumptionSessions,
        })
        .from(schema.consumptionSessionIntervals)
        .innerJoin(
          schema.consumptionSessions,
          eq(
            schema.consumptionSessions.id,
            schema.consumptionSessionIntervals.sessionId,
          ),
        )
        .where(
          and(
            eq(schema.consumptionSessions.userId, userId),
            eq(
              schema.consumptionSessionIntervals.idempotencyKey,
              input.idempotencyKey,
            ),
          ),
        )
        .limit(1);

      if (existing[0]) {
        return {
          activityId: existing[0].interval.id,
          sessionId: existing[0].session.id,
          sessionStatus: existing[0].session.status as
            | "pending"
            | "qualified"
            | "ended",
          sessionActiveDuration:
            existing[0].session.activeDurationSeconds ?? 0,
        };
      }
    }

    const locator = readingLocatorSchema.parse(input.locator);
    const startedAt = input.startedAt ? new Date(input.startedAt) : new Date();

    let validatedDuration: number;
    try {
      validatedDuration = validateActivityDuration(
        input.duration,
        this.policy,
        input.visibility,
        input.startedAt ? startedAt : undefined,
      );
    } catch {
      throw new ValidationError("Invalid activity duration");
    }

    const session = await this.sessions.attachActivity(
      userId,
      representationId,
      {
        locator,
        duration: validatedDuration,
        startedAt,
        deviceId: input.deviceId,
        clientId: input.clientId,
      },
    );

    const activityId = generateId();
    const endedAt = new Date(startedAt.getTime() + validatedDuration * 1000);
    await this.db.insert(schema.consumptionSessionIntervals).values({
      id: activityId,
      sessionId: session.id,
      startedAt,
      endedAt,
      activeSeconds: validatedDuration,
      contentSeconds: validatedDuration,
      playbackSpeed: 1,
      idempotencyKey: input.idempotencyKey ?? null,
      createdAt: startedAt,
    });

    if (this.statsRecorder) {
      let subjectType = "unknown";
      let subjectId = representationId;
      try {
        const work = await resolveWorkFromRepresentation(
          this.db,
          representationId,
        );
        subjectType = work.workType;
        subjectId = work.workId;
      } catch {
        // representation gone; keep an opaque subject
      }
      await this.statsRecorder.upsertFact({
        userId,
        kind: "session",
        subjectType,
        subjectId,
        occurredAt: startedAt,
        value: session.activeDuration,
        unit: "seconds",
        source: "consumption_session",
        sourceKey: session.id,
      });
    }

    return {
      activityId,
      sessionId: session.id,
      sessionStatus: session.status,
      sessionActiveDuration: session.activeDuration,
    };
  }

  async listActivity(
    userId: string,
    filters: {
      representationId?: string;
      sessionId?: string;
      limit?: number;
    },
  ) {
    const conditions = [eq(schema.consumptionSessions.userId, userId)];
    if (filters.representationId) {
      conditions.push(
        eq(
          schema.consumptionSessions.representationId,
          filters.representationId,
        ),
      );
    }
    if (filters.sessionId) {
      conditions.push(eq(schema.consumptionSessions.id, filters.sessionId));
    }

    const rows = await this.db
      .select({
        interval: schema.consumptionSessionIntervals,
        session: schema.consumptionSessions,
      })
      .from(schema.consumptionSessionIntervals)
      .innerJoin(
        schema.consumptionSessions,
        eq(
          schema.consumptionSessions.id,
          schema.consumptionSessionIntervals.sessionId,
        ),
      )
      .where(and(...conditions))
      .orderBy(desc(schema.consumptionSessionIntervals.startedAt))
      .limit(filters.limit ?? 100);

    return rows.map((r) => ({
      id: r.interval.id,
      representationId: r.session.representationId ?? "",
      sessionId: r.session.id,
      locator: r.session.endingLocatorJson ?? {},
      startedAt: r.interval.startedAt.toISOString(),
      duration: r.interval.activeSeconds,
      deviceId: r.session.deviceId,
      clientId: r.session.clientId,
    }));
  }
}
