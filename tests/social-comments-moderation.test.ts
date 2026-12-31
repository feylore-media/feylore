import { describe, expect, it, vi } from "vitest";
import {
  createContentReportSchema,
  createSocialCommentSchema,
  moderationDecisionSchema,
  toggleSocialReactionSchema,
} from "../src/shared/social.js";
import { NotFoundError } from "../src/shared/errors.js";
import { SocialCommentService } from "../src/server/modules/social/comments.js";
import { ModerationService } from "../src/server/modules/social/moderation.js";
import type { AuthUser } from "../src/server/modules/authorization/service.js";

const viewer: AuthUser = {
  id: "11111111-1111-4111-8111-111111111111",
  email: "viewer@example.com",
  displayName: "Viewer",
  discriminator: "1001",
  profileHandle: "viewer",
  locale: "en",
  permissions: new Set(),
  roleNames: ["user"],
  sessionId: "sess-1",
};

describe("Wave S4 social comments, reactions & moderation contracts", () => {
  it("validates comment creation with optional spoilerText and parentCommentId", () => {
    const valid = createSocialCommentSchema.parse({
      targetType: "profile",
      targetId: "22222222-2222-4222-8222-222222222222",
      body: "Loved your reading list!",
      spoilerProtected: true,
    });
    expect(valid.body).toBe("Loved your reading list!");
    expect(valid.spoilerProtected).toBe(true);

    expect(() =>
      createSocialCommentSchema.parse({
        targetType: "profile",
        targetId: "not-a-uuid",
        body: "hi",
      }),
    ).toThrow();
  });

  it("validates reaction toggles and content reports", () => {
    expect(
      toggleSocialReactionSchema.parse({
        targetType: "comment",
        targetId: "33333333-3333-4333-8333-333333333333",
        emoji: "🎉",
      }).emoji,
    ).toBe("🎉");

    const report = createContentReportSchema.parse({
      targetType: "message",
      targetId: "44444444-4444-4444-8444-444444444444",
      reason: "harassment",
      details: "Repeated unwanted messages",
    });
    expect(report.reason).toBe("harassment");

    expect(
      moderationDecisionSchema.parse({
        actionType: "hide_content",
        reason: "Violates community guidelines",
      }).actionType,
    ).toBe("hide_content");
  });

  it("fails closed in SocialCommentService.assertParentAccessible when blocked or unauthorized", async () => {
    const blocks = {
      isBlockedEitherWay: vi.fn().mockResolvedValue(true),
    };
    const profiles = {
      findById: vi
        .fn()
        .mockResolvedValue({ id: "22222222-2222-4222-8222-222222222222" }),
      canViewProfileAsync: vi.fn().mockResolvedValue(true),
    };
    const shelves = {
      requireView: vi.fn().mockResolvedValue(undefined),
    };
    const db = { query: {} } as never;

    const svc = new SocialCommentService(
      db,
      blocks as never,
      profiles as never,
      shelves as never,
    );

    await expect(
      svc.assertParentAccessible(
        viewer,
        "profile",
        "22222222-2222-4222-8222-222222222222",
      ),
    ).rejects.toBeInstanceOf(NotFoundError);

    blocks.isBlockedEitherWay.mockResolvedValue(false);
    profiles.canViewProfileAsync.mockResolvedValue(false);

    await expect(
      svc.assertParentAccessible(
        viewer,
        "profile",
        "22222222-2222-4222-8222-222222222222",
      ),
    ).rejects.toBeInstanceOf(NotFoundError);

    await svc.assertParentAccessible(
      viewer,
      "shelf",
      "55555555-5555-4555-8555-555555555555",
    );
    expect(shelves.requireView).toHaveBeenCalledWith(
      viewer,
      "55555555-5555-4555-8555-555555555555",
    );
  });

  it("captures bounded snapshots when reporting a message without exposing full conversation", async () => {
    const insertedValues: unknown[] = [];
    const longBody = "a".repeat(800);
    const db = {
      query: {
        conversationMessages: {
          findFirst: vi.fn().mockResolvedValue({
            id: "66666666-6666-4666-8666-666666666666",
            conversationId: "77777777-7777-4777-8777-777777777777",
            senderUserId: "88888888-8888-4888-8888-888888888888",
            body: longBody,
          }),
        },
      },
      insert: vi.fn().mockReturnValue({
        values: vi.fn().mockImplementation(async (val) => {
          insertedValues.push(val);
        }),
      }),
    } as never;

    const mod = new ModerationService(db);
    await mod.createReport(viewer, {
      targetType: "message",
      targetId: "66666666-6666-4666-8666-666666666666",
      reason: "spam",
    });

    expect(insertedValues).toHaveLength(1);
    const row = insertedValues[0] as {
      contextSnapshotJson: { reportedUserId: string; excerpt: string };
    };
    expect(row.contextSnapshotJson.reportedUserId).toBe(
      "88888888-8888-4888-8888-888888888888",
    );
    expect(row.contextSnapshotJson.excerpt).toHaveLength(500);
  });
});
