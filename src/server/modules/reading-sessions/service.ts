import { eq, and, desc, isNull } from "drizzle-orm";
import type { Database } from "../../db/client.js";
import * as schema from "../../db/schema.js";
import { generateId } from "../../security/crypto.js";
import { NotFoundError } from "../../../shared/errors.js";
import type { ReadingLocator } from "../../../shared/reading-progress.js";
import { readingLocatorSchema } from "../../../shared/reading-progress.js";
import type {
  ReadingSessionPublic,
  ReadingSessionStatus,
} from "../../../shared/reading-sessions.js";
import type { ReadingSessionPolicy } from "./policy.js";
import { maxSessionActiveDuration } from "../reading-activity/validate-duration.js";
import { resolveWorkFromRepresentation } from "../reading-progress/resolve-work.js";

function mediaTypeForWork(workType: string): "books" | "comics" | "audiobooks" {
  if (workType === "comic") return "comics";
  if (workType === "audiobook") return "audiobooks";
  return "books";
}

export class ReadingSessionService {
  constructor(
    private readonly db: Database,
    private readonly policy: ReadingSessionPolicy,
  ) {}

  private toPublic(
    row: typeof schema.consumptionSessions.$inferSelect,
  ): ReadingSessionPublic {
    return {
      id: row.id,
      representationId: row.representationId ?? "",
      startedAt: row.startedAt.toISOString(),
      endedAt: row.endedAt?.toISOString() ?? null,
      activeDuration: row.activeDurationSeconds ?? 0,
      startingLocator: row.startingLocatorJson
        ? readingLocatorSchema.parse(row.startingLocatorJson)
        : null,
      endingLocator: row.endingLocatorJson
        ? readingLocatorSchema.parse(row.endingLocatorJson)
        : null,
      deviceId: row.deviceId,
      clientId: row.clientId,
      status: row.status as ReadingSessionStatus,
      qualifiedAt:
        row.status === "qualified" ? row.updatedAt.toISOString() : null,
    };
  }

  async getSession(
    userId: string,
    sessionId: string,
  ): Promise<ReadingSessionPublic | null> {
    const row = await this.db.query.consumptionSessions.findFirst({
      where: and(
        eq(schema.consumptionSessions.id, sessionId),
        eq(schema.consumptionSessions.userId, userId),
      ),
    });
    return row ? this.toPublic(row) : null;
  }

  async listSessions(
    userId: string,
    filters: {
      representationId?: string;
      status?: ReadingSessionStatus;
      qualifiedOnly?: boolean;
      limit?: number;
    },
  ): Promise<ReadingSessionPublic[]> {
    const conditions = [
      eq(schema.consumptionSessions.userId, userId),
      isNull(schema.consumptionSessions.dismissedAt),
      isNull(schema.consumptionSessions.mergedIntoSessionId),
    ];
    if (filters.representationId) {
      conditions.push(
        eq(
          schema.consumptionSessions.representationId,
          filters.representationId,
        ),
      );
    }
    if (filters.status) {
      conditions.push(eq(schema.consumptionSessions.status, filters.status));
    }
    if (filters.qualifiedOnly) {
      conditions.push(eq(schema.consumptionSessions.status, "qualified"));
    }

    const rows = await this.db
      .select()
      .from(schema.consumptionSessions)
      .where(and(...conditions))
      .orderBy(desc(schema.consumptionSessions.startedAt))
      .limit(filters.limit ?? 50);

    return rows.map((r) => this.toPublic(r));
  }

  async findOpenSession(
    userId: string,
    representationId: string,
    clientId?: string | null,
  ) {
    const openConditions = [
      eq(schema.consumptionSessions.userId, userId),
      eq(schema.consumptionSessions.representationId, representationId),
      isNull(schema.consumptionSessions.endedAt),
    ];
    if (clientId) {
      openConditions.push(eq(schema.consumptionSessions.clientId, clientId));
    }

    const rows = await this.db
      .select()
      .from(schema.consumptionSessions)
      .where(and(...openConditions))
      .orderBy(desc(schema.consumptionSessions.startedAt))
      .limit(1);

    return rows[0] ?? null;
  }

  async createSession(
    userId: string,
    representationId: string,
    input: {
      startingLocator?: ReadingLocator;
      deviceId?: string;
      clientId?: string;
      startedAt?: Date;
    },
  ) {
    const id = generateId();
    const now = new Date();
    const startedAt = input.startedAt ?? now;
    let workType = "book";
    let workId = representationId;
    try {
      const w = await resolveWorkFromRepresentation(this.db, representationId);
      workType = w.workType;
      workId = w.workId;
    } catch {
      // Fallback opaque id
    }

    await this.db.insert(schema.consumptionSessions).values({
      id,
      userId,
      mediaType: mediaTypeForWork(workType),
      workType,
      workId,
      representationId,
      startedAt,
      activeDurationSeconds: 0,
      contentDurationConsumedSeconds: 0,
      intervalPrecision: "exact_intervals",
      startingLocatorJson: (input.startingLocator ?? null) as Record<
        string,
        unknown
      > | null,
      endingLocatorJson: (input.startingLocator ?? null) as Record<
        string,
        unknown
      > | null,
      deviceId: input.deviceId,
      clientId: input.clientId,
      status: "pending",
      sourceType: "feylore",
      provenance: "observed",
      lastHeartbeatAt: now,
      createdAt: now,
      updatedAt: now,
    });
    return this.getSession(userId, id);
  }

  private async qualifyIfNeeded(
    sessionId: string,
    activeDuration: number,
    now: Date,
  ) {
    const session = await this.db.query.consumptionSessions.findFirst({
      where: eq(schema.consumptionSessions.id, sessionId),
    });
    if (!session || session.status === "ended") return;

    if (
      session.status === "pending" &&
      activeDuration >= this.policy.qualificationSeconds
    ) {
      await this.db
        .update(schema.consumptionSessions)
        .set({
          status: "qualified",
          updatedAt: now,
        })
        .where(eq(schema.consumptionSessions.id, sessionId));
    }
  }

  async attachActivity(
    userId: string,
    representationId: string,
    input: {
      locator: ReadingLocator;
      duration: number;
      startedAt: Date;
      deviceId?: string;
      clientId?: string;
    },
  ): Promise<ReadingSessionPublic> {
    const now = new Date();
    let session: typeof schema.consumptionSessions.$inferSelect | null =
      await this.findOpenSession(userId, representationId, input.clientId);

    if (session && session.lastHeartbeatAt) {
      const gapSeconds =
        (now.getTime() - session.lastHeartbeatAt.getTime()) / 1000;
      if (gapSeconds > this.policy.inactivitySeconds) {
        await this.endSession(userId, session.id, {
          endingLocator: input.locator,
        });
        session = null;
      }
    }

    if (!session) {
      const created = await this.createSession(userId, representationId, {
        startingLocator: input.locator,
        deviceId: input.deviceId,
        clientId: input.clientId,
        startedAt: input.startedAt,
      });
      if (!created) throw new NotFoundError("Session not found");
      const row = await this.db.query.consumptionSessions.findFirst({
        where: eq(schema.consumptionSessions.id, created.id),
      });
      if (!row) throw new NotFoundError("Session not found");
      session = row;
    }

    const maxAllowed = maxSessionActiveDuration(
      session.startedAt,
      session.endedAt,
      now,
    );
    const currentActive = session.activeDurationSeconds ?? 0;
    const newActiveDuration = Math.min(
      currentActive + input.duration,
      maxAllowed,
    );

    const startingLocator = session.startingLocatorJson
      ? readingLocatorSchema.parse(session.startingLocatorJson)
      : input.locator;

    await this.db
      .update(schema.consumptionSessions)
      .set({
        activeDurationSeconds: newActiveDuration,
        contentDurationConsumedSeconds: newActiveDuration,
        startingLocatorJson: startingLocator as Record<string, unknown>,
        endingLocatorJson: input.locator as Record<string, unknown>,
        lastHeartbeatAt: now,
        deviceId: input.deviceId ?? session.deviceId,
        clientId: input.clientId ?? session.clientId,
        updatedAt: now,
      })
      .where(eq(schema.consumptionSessions.id, session.id));

    await this.qualifyIfNeeded(session.id, newActiveDuration, now);

    const updated = await this.getSession(userId, session.id);
    return updated!;
  }

  async endSession(
    userId: string,
    sessionId: string,
    input?: { endingLocator?: ReadingLocator },
  ): Promise<ReadingSessionPublic | null> {
    const session = await this.db.query.consumptionSessions.findFirst({
      where: and(
        eq(schema.consumptionSessions.id, sessionId),
        eq(schema.consumptionSessions.userId, userId),
      ),
    });
    if (!session) return null;
    if (session.endedAt) return this.toPublic(session);

    const now = new Date();
    await this.db
      .update(schema.consumptionSessions)
      .set({
        endedAt: now,
        elapsedSeconds: Math.max(
          0,
          Math.round((now.getTime() - session.startedAt.getTime()) / 1000),
        ),
        status: "ended",
        endingLocatorJson: (input?.endingLocator ??
          session.endingLocatorJson ??
          null) as Record<string, unknown> | null,
        lastHeartbeatAt: now,
        updatedAt: now,
      })
      .where(eq(schema.consumptionSessions.id, sessionId));

    return this.getSession(userId, sessionId);
  }
}
