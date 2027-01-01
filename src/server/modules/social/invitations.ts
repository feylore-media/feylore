import { and, desc, eq } from "drizzle-orm";
import type { Database } from "../../db/client.js";
import * as schema from "../../db/schema.js";
import { generateId } from "../../security/crypto.js";
import {
  ForbiddenError,
  NotFoundError,
  ValidationError,
} from "../../../shared/errors.js";
import {
  createInvitationSchema,
  respondInvitationSchema,
  type InvitationKind,
  type InvitationState,
  type SocialInvitationPublic,
} from "../../../shared/social.js";
import type { AuthUser } from "../authorization/service.js";
import type { UserBlockService } from "../users/blocks-service.js";
import type { RealtimeHub } from "../realtime/hub.js";
import { loadSocialUserSummaries } from "./user-summary.js";
import {
  lookupResolvedTarget,
  resolveSocialTargets,
} from "./target-resolver.js";

export class InvitationService {
  private realtimeHub?: RealtimeHub;

  constructor(
    private readonly db: Database,
    private readonly blocks: UserBlockService,
  ) {}

  setRealtimeHub(hub: RealtimeHub) {
    this.realtimeHub = hub;
  }

  async create(
    inviter: AuthUser,
    rawInput: unknown,
  ): Promise<SocialInvitationPublic> {
    const input = createInvitationSchema.parse(rawInput);
    if (input.inviteeUserId === inviter.id) {
      throw new ValidationError("You cannot invite yourself");
    }

    const invitee = await this.db.query.users.findFirst({
      where: eq(schema.users.id, input.inviteeUserId),
    });
    if (!invitee || invitee.disabledAt) {
      throw new NotFoundError("Invitee not found");
    }
    if (await this.blocks.isBlockedEitherWay(inviter.id, invitee.id)) {
      throw new ForbiddenError("Cannot invite this user");
    }

    const existingPending = await this.db.query.socialInvitations.findFirst({
      where: and(
        eq(schema.socialInvitations.inviterUserId, inviter.id),
        eq(schema.socialInvitations.inviteeUserId, invitee.id),
        eq(schema.socialInvitations.kind, input.kind),
        eq(schema.socialInvitations.targetId, input.targetId),
        eq(schema.socialInvitations.state, "pending"),
      ),
    });
    if (existingPending) {
      const list = await this.listForUser(inviter, "sent", undefined, 50);
      const found = list.find((inv) => inv.id === existingPending.id);
      if (found) return found;
    }

    const id = generateId();
    await this.db.insert(schema.socialInvitations).values({
      id,
      kind: input.kind,
      targetId: input.targetId,
      inviterUserId: inviter.id,
      inviteeUserId: invitee.id,
      message: input.message ?? null,
      state: "pending",
      expiresAt: input.expiresAt ? new Date(input.expiresAt) : null,
    });

    if (this.realtimeHub) {
      await this.realtimeHub.publishSignal({
        topic: "invitations",
        eventType: "invitation.created",
        targetUserIds: [invitee.id],
        entityId: id,
        meta: {
          invitationKind: input.kind,
          inviterUserId: inviter.id,
        },
      });
    }

    const list = await this.listForUser(inviter, "sent", undefined, 50);
    const created = list.find((inv) => inv.id === id);
    if (!created) throw new NotFoundError("Invitation not found");
    return created;
  }

  async listForUser(
    viewer: AuthUser,
    direction: "received" | "sent" = "received",
    state?: InvitationState,
    limit = 50,
  ): Promise<SocialInvitationPublic[]> {
    const bounded = Math.min(Math.max(limit, 1), 100);
    const dirCol =
      direction === "sent"
        ? schema.socialInvitations.inviterUserId
        : schema.socialInvitations.inviteeUserId;

    const conditions = [eq(dirCol, viewer.id)];
    if (state) {
      conditions.push(eq(schema.socialInvitations.state, state));
    }

    const rows = await this.db
      .select()
      .from(schema.socialInvitations)
      .where(and(...conditions))
      .orderBy(desc(schema.socialInvitations.createdAt))
      .limit(bounded);

    const now = Date.now();
    const blocked = await this.blocks.getBlockedPartnerIds(viewer.id);
    const visible = rows.filter(
      (r) => !blocked.has(r.inviterUserId) && !blocked.has(r.inviteeUserId),
    );

    const userIds = visible.flatMap((r) => [r.inviterUserId, r.inviteeUserId]);
    const [users, targets] = await Promise.all([
      loadSocialUserSummaries(this.db, userIds),
      resolveSocialTargets(
        this.db,
        viewer.id,
        visible.map((r) => ({ kind: r.kind, id: r.targetId })),
      ),
    ]);

    return visible
      .map((r): SocialInvitationPublic | null => {
        const inviter = users.get(r.inviterUserId);
        const invitee = users.get(r.inviteeUserId);
        if (!inviter || !invitee) return null;
        const effectiveState: InvitationState =
          r.state === "pending" && r.expiresAt && r.expiresAt.getTime() < now
            ? "expired"
            : (r.state as InvitationState);
        return {
          id: r.id,
          kind: r.kind as InvitationKind,
          targetId: r.targetId,
          message: r.message ?? null,
          state: effectiveState,
          expiresAt: r.expiresAt ? r.expiresAt.toISOString() : null,
          respondedAt: r.respondedAt ? r.respondedAt.toISOString() : null,
          createdAt: r.createdAt.toISOString(),
          inviter,
          invitee,
          target: lookupResolvedTarget(targets, r.kind, r.targetId),
        };
      })
      .filter((x): x is SocialInvitationPublic => x !== null);
  }

  async respond(
    viewer: AuthUser,
    invitationId: string,
    rawInput: unknown,
  ): Promise<{ id: string; state: InvitationState }> {
    const input = respondInvitationSchema.parse(rawInput);
    const existing = await this.db.query.socialInvitations.findFirst({
      where: eq(schema.socialInvitations.id, invitationId),
    });
    if (!existing) throw new NotFoundError("Invitation not found");

    if (
      existing.state !== "pending" ||
      (existing.expiresAt && existing.expiresAt.getTime() < Date.now())
    ) {
      throw new ValidationError("Invitation is no longer pending");
    }

    let nextState: InvitationState;
    if (input.action === "accept" || input.action === "decline") {
      if (existing.inviteeUserId !== viewer.id) {
        throw new ForbiddenError("Only the invitee can accept or decline");
      }
      nextState = input.action === "accept" ? "accepted" : "declined";
    } else {
      if (existing.inviterUserId !== viewer.id) {
        throw new ForbiddenError("Only the inviter can cancel or revoke");
      }
      nextState = input.action === "cancel" ? "cancelled" : "revoked";
    }

    await this.db
      .update(schema.socialInvitations)
      .set({
        state: nextState,
        respondedAt: new Date(),
      })
      .where(eq(schema.socialInvitations.id, invitationId));

    if (nextState === "accepted") {
      if (existing.kind === "conversation") {
        await this.db
          .insert(schema.conversationParticipants)
          .values({
            conversationId: existing.targetId,
            userId: viewer.id,
            role: "member",
            membershipState: "active",
          })
          .onConflictDoNothing();
      } else if (existing.kind === "club") {
        await this.db
          .insert(schema.clubMembers)
          .values({
            clubId: existing.targetId,
            userId: viewer.id,
            role: "member",
          })
          .onConflictDoNothing();
      } else if (existing.kind === "buddy_read") {
        const readRow = await this.db.query.clubReads.findFirst({
          where: eq(schema.clubReads.id, existing.targetId),
        });
        if (readRow) {
          await this.db
            .insert(schema.clubMembers)
            .values({
              clubId: readRow.clubId,
              userId: viewer.id,
              role: "member",
            })
            .onConflictDoNothing();
        }
      }
    }

    return { id: invitationId, state: nextState };
  }
}
