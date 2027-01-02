import { and, desc, eq, or } from "drizzle-orm";
import type { Database } from "../../db/client.js";
import * as schema from "../../db/schema.js";
import { generateId } from "../../security/crypto.js";
import {
  ForbiddenError,
  NotFoundError,
  ValidationError,
} from "../../../shared/errors.js";
import {
  createRecommendationSchema,
  respondRecommendationSchema,
  type RecommendationState,
  type RecommendationTargetType,
  type SocialRecommendationPublic,
} from "../../../shared/social.js";
import type { AuthUser } from "../authorization/service.js";
import type { UserBlockService } from "../users/blocks-service.js";
import type { RealtimeHub } from "../realtime/hub.js";
import { loadSocialUserSummaries } from "./user-summary.js";
import {
  lookupResolvedTarget,
  resolveSocialTargets,
} from "./target-resolver.js";

export class RecommendationService {
  private realtimeHub?: RealtimeHub;

  constructor(
    private readonly db: Database,
    private readonly blocks: UserBlockService,
  ) {}

  setRealtimeHub(hub: RealtimeHub) {
    this.realtimeHub = hub;
  }

  async create(
    sender: AuthUser,
    rawInput: unknown,
  ): Promise<SocialRecommendationPublic> {
    const input = createRecommendationSchema.parse(rawInput);
    if (input.recipientUserId === sender.id) {
      throw new ValidationError("You cannot recommend to yourself");
    }

    const recipient = await this.db.query.users.findFirst({
      where: eq(schema.users.id, input.recipientUserId),
    });
    if (!recipient || recipient.disabledAt) {
      throw new NotFoundError("Recipient not found");
    }
    if (await this.blocks.isBlockedEitherWay(sender.id, recipient.id)) {
      throw new ForbiddenError("Cannot send recommendation to this user");
    }

    const existingPending = await this.db.query.socialRecommendations.findFirst(
      {
        where: and(
          eq(schema.socialRecommendations.senderUserId, sender.id),
          eq(schema.socialRecommendations.recipientUserId, recipient.id),
          eq(schema.socialRecommendations.targetType, input.targetType),
          eq(schema.socialRecommendations.targetId, input.targetId),
          eq(schema.socialRecommendations.state, "pending"),
        ),
      },
    );
    if (existingPending) {
      if (input.note !== undefined) {
        await this.db
          .update(schema.socialRecommendations)
          .set({ note: input.note ?? null, workType: input.workType ?? null })
          .where(eq(schema.socialRecommendations.id, existingPending.id));
      }
      const list = await this.listForUser(sender, "sent", undefined, 50);
      const found = list.find((r) => r.id === existingPending.id);
      if (found) return found;
    }

    const id = generateId();
    try {
      await this.db.insert(schema.socialRecommendations).values({
        id,
        senderUserId: sender.id,
        recipientUserId: recipient.id,
        targetType: input.targetType,
        targetId: input.targetId,
        workType: input.workType ?? null,
        note: input.note ?? null,
        state: "pending",
      });
    } catch (error) {
      const code =
        (error as { code?: string; cause?: { code?: string } })?.code ??
        (error as { cause?: { code?: string } })?.cause?.code;
      if (code === "23505") {
        const list = await this.listForUser(sender, "sent", "pending", 50);
        const existing = list.find(
          (r) =>
            r.recipient.id === recipient.id &&
            r.targetType === input.targetType &&
            r.targetId === input.targetId,
        );
        if (existing) return existing;
      }
      throw error;
    }

    if (this.realtimeHub) {
      await this.realtimeHub.publishSignal({
        topic: "notifications",
        eventType: "notification.created",
        targetUserIds: [recipient.id],
        entityId: id,
        meta: {
          kind: "recommendation",
          senderUserId: sender.id,
        },
      });
    }

    const list = await this.listForUser(sender, "sent", undefined, 50);
    const created = list.find((r) => r.id === id);
    if (!created) throw new NotFoundError("Recommendation not found");
    return created;
  }

  async listForUser(
    viewer: AuthUser,
    direction: "received" | "sent" = "received",
    state?: RecommendationState,
    limit = 50,
  ): Promise<SocialRecommendationPublic[]> {
    const bounded = Math.min(Math.max(limit, 1), 100);
    const dirCol =
      direction === "sent"
        ? schema.socialRecommendations.senderUserId
        : schema.socialRecommendations.recipientUserId;

    const conditions = [eq(dirCol, viewer.id)];
    if (state) {
      conditions.push(eq(schema.socialRecommendations.state, state));
    }

    const rows = await this.db
      .select()
      .from(schema.socialRecommendations)
      .where(and(...conditions))
      .orderBy(desc(schema.socialRecommendations.createdAt))
      .limit(bounded);

    const blocked = await this.blocks.getBlockedPartnerIds(viewer.id);
    const visible = rows.filter(
      (r) => !blocked.has(r.senderUserId) && !blocked.has(r.recipientUserId),
    );

    const userIds = visible.flatMap((r) => [r.senderUserId, r.recipientUserId]);
    const [users, targets] = await Promise.all([
      loadSocialUserSummaries(this.db, userIds),
      resolveSocialTargets(
        this.db,
        viewer.id,
        visible.map((r) => ({
          kind: r.targetType,
          id: r.targetId,
          workType: r.workType,
        })),
      ),
    ]);

    return visible
      .map((r): SocialRecommendationPublic | null => {
        const senderSummary = users.get(r.senderUserId);
        const recipientSummary = users.get(r.recipientUserId);
        if (!senderSummary || !recipientSummary) return null;
        return {
          id: r.id,
          targetType: r.targetType as RecommendationTargetType,
          targetId: r.targetId,
          workType: r.workType ?? null,
          note: r.note ?? null,
          state: r.state as RecommendationState,
          respondedAt: r.respondedAt ? r.respondedAt.toISOString() : null,
          createdAt: r.createdAt.toISOString(),
          sender: senderSummary,
          recipient: recipientSummary,
          target: lookupResolvedTarget(
            targets,
            r.targetType,
            r.targetId,
            r.workType,
          ),
        };
      })
      .filter((x): x is SocialRecommendationPublic => x !== null);
  }

  async respond(
    viewer: AuthUser,
    recommendationId: string,
    rawInput: unknown,
  ): Promise<{ id: string; state: RecommendationState }> {
    const input = respondRecommendationSchema.parse(rawInput);
    const existing = await this.db.query.socialRecommendations.findFirst({
      where: eq(schema.socialRecommendations.id, recommendationId),
    });
    if (!existing) throw new NotFoundError("Recommendation not found");
    if (existing.recipientUserId !== viewer.id) {
      throw new ForbiddenError("Only the recipient can respond");
    }

    await this.db
      .update(schema.socialRecommendations)
      .set({
        state: input.state,
        respondedAt: new Date(),
      })
      .where(
        and(
          eq(schema.socialRecommendations.id, recommendationId),
          or(
            eq(schema.socialRecommendations.recipientUserId, viewer.id),
            eq(schema.socialRecommendations.senderUserId, viewer.id),
          ),
        ),
      );

    if (
      input.state === "added_to_wishlist" &&
      existing.targetType === "work" &&
      existing.workType
    ) {
      await this.db
        .insert(schema.userPlannedItems)
        .values({
          id: generateId(),
          userId: viewer.id,
          subjectType: existing.workType,
          subjectId: existing.targetId,
          intent: "acquisition_wishlist",
        })
        .onConflictDoNothing();
    }

    return { id: recommendationId, state: input.state };
  }
}
