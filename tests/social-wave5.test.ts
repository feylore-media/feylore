import { describe, expect, it, vi } from "vitest";
import {
  createInvitationSchema,
  createRecommendationSchema,
  playlistCollaboratorSchema,
  respondInvitationSchema,
  respondRecommendationSchema,
  updatePlaylistVisibilitySchema,
} from "../src/shared/social.js";
import { ForbiddenError, ValidationError } from "../src/shared/errors.js";
import { RecommendationService } from "../src/server/modules/social/recommendations.js";
import { InvitationService } from "../src/server/modules/social/invitations.js";
import type { AuthUser } from "../src/server/modules/authorization/service.js";

const alice: AuthUser = {
  id: "11111111-1111-4111-8111-111111111111",
  email: "alice@example.com",
  displayName: "Alice",
  discriminator: "1001",
  profileHandle: "alice",
  locale: "en",
  permissions: new Set(),
  roleNames: ["user"],
  sessionId: "sess-a",
};

const bobId = "22222222-2222-4222-8222-222222222222";

describe("Wave S5 recommendations, invitations & playlist social contracts", () => {
  it("validates recommendation, invitation, and playlist visibility schemas", () => {
    const rec = createRecommendationSchema.parse({
      recipientUserId: bobId,
      targetType: "work",
      targetId: "33333333-3333-4333-8333-333333333333",
      workType: "book",
      note: "Must read!",
    });
    expect(rec.targetType).toBe("work");

    expect(
      respondRecommendationSchema.parse({ state: "added_to_wishlist" }).state,
    ).toBe("added_to_wishlist");

    const inv = createInvitationSchema.parse({
      kind: "buddy_read",
      targetId: "44444444-4444-4444-8444-444444444444",
      inviteeUserId: bobId,
    });
    expect(inv.kind).toBe("buddy_read");

    expect(respondInvitationSchema.parse({ action: "accept" }).action).toBe(
      "accept",
    );

    expect(
      updatePlaylistVisibilitySchema.parse({ visibility: "followers" })
        .visibility,
    ).toBe("followers");

    expect(
      playlistCollaboratorSchema.parse({ userId: bobId, role: "editor" }).role,
    ).toBe("editor");
  });

  it("blocks self-recommendations and blocked recipients", async () => {
    const blocks = {
      isBlockedEitherWay: vi.fn().mockResolvedValue(true),
    };
    const db = {
      query: {
        users: {
          findFirst: vi.fn().mockResolvedValue({ id: bobId, disabledAt: null }),
        },
      },
    } as never;

    const svc = new RecommendationService(db, blocks as never);

    await expect(
      svc.create(alice, {
        recipientUserId: alice.id,
        targetType: "work",
        targetId: "w1",
      }),
    ).rejects.toBeInstanceOf(ValidationError);

    await expect(
      svc.create(alice, {
        recipientUserId: bobId,
        targetType: "work",
        targetId: "w1",
      }),
    ).rejects.toBeInstanceOf(ForbiddenError);
  });

  it("enforces invitee-only accept/decline and pending state on invitations", async () => {
    const findFirst = vi.fn().mockResolvedValue({
      id: "55555555-5555-4555-8555-555555555555",
      inviterUserId: alice.id,
      inviteeUserId: bobId,
      state: "pending",
      expiresAt: null,
    });
    const db = {
      query: {
        socialInvitations: {
          findFirst,
        },
      },
    };
    const svc = new InvitationService(db as never, {} as never);

    await expect(
      svc.respond(alice, "55555555-5555-4555-8555-555555555555", {
        action: "accept",
      }),
    ).rejects.toBeInstanceOf(ForbiddenError);

    findFirst.mockResolvedValue({
      id: "55555555-5555-4555-8555-555555555555",
      inviterUserId: alice.id,
      inviteeUserId: bobId,
      state: "declined",
      expiresAt: null,
    });

    await expect(
      svc.respond(alice, "55555555-5555-4555-8555-555555555555", {
        action: "cancel",
      }),
    ).rejects.toBeInstanceOf(ValidationError);
  });
});
