import { describe, it, expect } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router";
import { NotFoundError } from "../../src/shared/errors.js";
import {
  PROFILE_CARD_BIO_MAX,
  formatDisplayTag,
  formatRemoteIdentity,
  identityDisplayName,
  isNavigableUserIdentity,
  truncateProfileCardBio,
  userProfilePath,
} from "../../src/shared/user-identity.js";
import { buildProfileCardView } from "../../src/server/modules/profiles/view.js";
import { UserIdentity } from "../../src/web/components/users/UserIdentity.js";

describe("global user identity presentation rules", () => {
  it("formats display tags with 4-digit discriminator", () => {
    expect(formatDisplayTag("Sally", "4821")).toBe("Sally#4821");
    expect(formatDisplayTag("  Sally  ", "0007")).toBe("Sally#0007");
    expect(formatDisplayTag("Sally", null)).toBe("Sally");
  });

  it("formats federated remote identities as Display Name @ domain", () => {
    expect(formatRemoteIdentity("Sally", "BOOKS.EXAMPLE")).toBe(
      "Sally @ books.example",
    );
  });

  it("links known identities to the canonical /u/:handle path", () => {
    expect(userProfilePath("sally")).toBe("/u/sally");
    expect(userProfilePath("sally-4821")).toBe("/u/sally-4821");
  });

  it("treats missing/empty identities as non-navigable", () => {
    expect(isNavigableUserIdentity(null)).toBe(false);
    expect(isNavigableUserIdentity(undefined)).toBe(false);
    expect(isNavigableUserIdentity({ id: "", displayName: "Sally" })).toBe(
      false,
    );
    expect(isNavigableUserIdentity({ id: "u1", displayName: "  " })).toBe(
      false,
    );
    expect(isNavigableUserIdentity({ id: "u1", displayName: "Sally" })).toBe(
      true,
    );
  });

  it("normalizes display names", () => {
    expect(identityDisplayName({ id: "u1", displayName: "  Sally  " })).toBe(
      "Sally",
    );
  });

  it("truncates hover-card bios to identity-sized previews", () => {
    expect(truncateProfileCardBio(null)).toBeNull();
    expect(truncateProfileCardBio("  ")).toBeNull();
    expect(truncateProfileCardBio("Short bio")).toBe("Short bio");
    const long = "x".repeat(PROFILE_CARD_BIO_MAX + 50);
    const truncated = truncateProfileCardBio(long);
    expect(truncated).not.toBeNull();
    expect(truncated!.length).toBeLessThanOrEqual(PROFILE_CARD_BIO_MAX);
  });
});

function cardDeps(args: {
  user?: Record<string, unknown> | null;
  canView?: boolean;
  pronouns?: string | null;
  followers?: number;
  isFollowing?: boolean;
}) {
  const user =
    args.user === undefined
      ? {
          id: "user-1",
          displayName: "Sally",
          discriminator: "4821",
          profileHandle: "sally",
          avatarFileId: "avatar-1",
          bio: "Short bio",
        }
      : args.user;
  return {
    profiles: {
      findById: async () => user,
      canViewProfileAsync: async () => args.canView !== false,
      avatarUrl: (fileId: string | null | undefined, userId?: string) =>
        fileId
          ? `/api/v1/users/${userId ?? "user-1"}/avatar?v=${fileId}`
          : undefined,
    },
    platform: {
      getProfileRow: async () => ({ pronouns: args.pronouns ?? null }),
      getFollowState: async () => ({
        followers: args.followers ?? 3,
        following: 1,
        isFollowing: args.isFollowing ?? false,
      }),
    },
    db: {},
  };
}

describe("profile card endpoint contract", () => {
  it("returns identity-only card data for viewers who can access the profile", async () => {
    const deps = cardDeps({});
    const card = await buildProfileCardView(
      deps as never,
      "user-1",
      "viewer-1",
    );
    expect(card).toMatchObject({
      userId: "user-1",
      displayName: "Sally",
      discriminator: "4821",
      profileHandle: "sally",
      avatarUrl: "/api/v1/users/user-1/avatar?v=avatar-1",
      pronouns: null,
      bio: "Short bio",
      followerCount: 3,
      viewerIsFollowing: false,
    });
    expect(card).not.toHaveProperty("artifacts");
    expect(card).not.toHaveProperty("activity");
    expect(card).not.toHaveProperty("counts");
  });

  it("truncates long bios server-side", async () => {
    const deps = cardDeps({
      user: {
        id: "user-1",
        displayName: "Sally",
        discriminator: "4821",
        profileHandle: "sally",
        avatarFileId: null,
        bio: "y".repeat(PROFILE_CARD_BIO_MAX + 100),
      },
    });
    const card = await buildProfileCardView(
      deps as never,
      "user-1",
      "viewer-1",
    );
    expect(card.bio).not.toBeNull();
    expect(card.bio!.length).toBeLessThanOrEqual(PROFILE_CARD_BIO_MAX);
  });

  it("reflects pronouns and follow state", async () => {
    const deps = cardDeps({ pronouns: "she/her", isFollowing: true });
    const card = await buildProfileCardView(
      deps as never,
      "user-1",
      "viewer-1",
    );
    expect(card.pronouns).toBe("she/her");
    expect(card.viewerIsFollowing).toBe(true);
  });

  it("withholds card metadata from viewers who cannot access the profile", async () => {
    const deps = cardDeps({ canView: false });
    await expect(
      buildProfileCardView(deps as never, "user-1", "viewer-1"),
    ).rejects.toBeInstanceOf(NotFoundError);
  });

  it("returns not-found for missing users without leaking existence details", async () => {
    const deps = cardDeps({ user: null });
    await expect(
      buildProfileCardView(deps as never, "missing-id", "viewer-1"),
    ).rejects.toBeInstanceOf(NotFoundError);
  });
});

describe("UserIdentity canonical rendering", () => {
  function render(
    user: unknown,
    variant: "compact" | "standard" | "rich" = "compact",
    extra?: { showDiscriminator?: boolean },
  ) {
    return renderToStaticMarkup(
      createElement(
        MemoryRouter,
        null,
        createElement(UserIdentity, {
          user: user as never,
          variant,
          withHoverCard: false,
          showDiscriminator: extra?.showDiscriminator,
        }),
      ),
    );
  }

  it("links every variant to the canonical /u/:handle path", () => {
    for (const variant of ["compact", "standard", "rich"] as const) {
      const html = render(
        {
          id: "u1",
          displayName: "Sally",
          discriminator: "4821",
          profileHandle: "sally",
        },
        variant,
      );
      expect(html).toContain('href="/u/sally"');
      expect(html).not.toContain("/users/");
      expect(html).toContain("Sally");
    }
  });

  it("renders remote federated identities without local profile links", () => {
    const html = render({
      id: "remote-1",
      displayName: "Sally",
      remoteInstance: "books.example",
    });
    expect(html).not.toContain("href=");
    expect(html).toContain("Sally");
    expect(html).toContain("@ books.example");
  });

  it("renders deleted/missing users as non-navigable text", () => {
    for (const user of [null, undefined, { id: "", displayName: "" }]) {
      const html = render(user);
      expect(html).not.toContain("href=");
      expect(html).toContain("Deleted user");
    }
  });

  it("applies display-name cosmetics cleanly", () => {
    const html = render(
      {
        id: "u1",
        displayName: "Sally",
        discriminator: "4821",
        profileHandle: "sally",
        cosmetics: {
          usernameStyle: "gradient",
          usernameColor: "rose",
          usernameAccentColor: "gold",
        },
      },
      "compact",
    );
    expect(html).toContain("--profile-name-color:var(--color-accent-rose)");
    expect(html).toContain(
      "--profile-name-accent:var(--color-icon-identity-secondary)",
    );
  });
});
