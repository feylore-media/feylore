import { describe, expect, it } from "vitest";
import {
  SOCIAL_ACTIVITY_DOMAINS,
  SOCIAL_ACTIVITY_TYPES,
  socialSubscriptionUpdateSchema,
} from "../src/shared/social.js";
import { SocialRelationshipService } from "../src/server/modules/social/relationships.js";
import {
  ForbiddenError,
  NotFoundError,
  ValidationError,
} from "../src/shared/errors.js";

describe("Social relationship contracts & service boundaries", () => {
  it("validates social activity subscription payloads", () => {
    const parsed = socialSubscriptionUpdateSchema.parse({
      mediaDomains: ["books", "music"],
      activityTypes: ["review", "rating"],
      notifyEnabled: false,
    });
    expect(parsed.mediaDomains).toEqual(["books", "music"]);
    expect(parsed.notifyEnabled).toBe(false);
    expect(SOCIAL_ACTIVITY_DOMAINS).toContain("podcasts");
    expect(SOCIAL_ACTIVITY_TYPES).toContain("recommendation");
  });

  it("prevents self-follow and self-mute", async () => {
    const svc = new SocialRelationshipService({} as never, {} as never);
    await expect(svc.follow("u1", "u1")).rejects.toBeInstanceOf(
      ValidationError,
    );
    await expect(svc.muteUser("u1", "u1")).rejects.toBeInstanceOf(
      ValidationError,
    );
    await expect(
      svc.updateSubscriptions("u1", "u1", {
        mediaDomains: ["books"],
        activityTypes: ["rating"],
        notifyEnabled: true,
      }),
    ).rejects.toBeInstanceOf(ValidationError);
  });

  it("rejects follow when target user is missing or disabled", async () => {
    const mockDb = {
      query: {
        users: { findFirst: async () => undefined },
      },
    };
    const svc = new SocialRelationshipService(mockDb as never, {} as never);
    await expect(svc.follow("u1", "u2")).rejects.toBeInstanceOf(NotFoundError);

    mockDb.query.users.findFirst = async () =>
      ({ id: "u2", disabledAt: new Date() }) as never;
    await expect(svc.follow("u1", "u2")).rejects.toBeInstanceOf(NotFoundError);
  });

  it("forbids follow when either direction has blocked the other", async () => {
    const mockDb = {
      query: {
        users: {
          findFirst: async () => ({ id: "u2", disabledAt: null }),
        },
      },
    };
    const mockBlocks = {
      isBlockedEitherWay: async () => true,
    };
    const svc = new SocialRelationshipService(
      mockDb as never,
      mockBlocks as never,
    );
    await expect(svc.follow("u1", "u2")).rejects.toBeInstanceOf(ForbiddenError);
  });
});
