import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { AppContext } from "../context.js";
import { requireAuth } from "./auth-hooks.js";
import { UnauthorizedError, ValidationError } from "../../shared/errors.js";
import {
  profileDisplayNameSchema,
  profileBioSchema,
  profileVisibilitySchema,
} from "../../shared/profile.js";

const AVATAR_UPLOAD_RATE_LIMIT = {
  config: {
    rateLimit: {
      max: 20,
      timeWindow: "5 minutes",
    },
  },
};

function serializeSessionUser(
  sessionUser: Awaited<ReturnType<AppContext["auth"]["resolveSession"]>>,
  hasPassword: boolean,
  rawTheme?: string | null,
) {
  if (!sessionUser) return null;
  const theme =
    rawTheme === "light" || rawTheme === "dark" || rawTheme === "system"
      ? rawTheme
      : sessionUser.theme === "light" ||
          sessionUser.theme === "dark" ||
          sessionUser.theme === "system"
        ? sessionUser.theme
        : "system";
  return {
    id: sessionUser.id,
    email: sessionUser.email,
    displayName: sessionUser.displayName,
    discriminator: sessionUser.discriminator,
    profileHandle: sessionUser.profileHandle,
    locale: sessionUser.locale,
    theme,
    permissions: [...sessionUser.permissions],
    roleNames: sessionUser.roleNames,
    hasPassword,
  };
}

export function registerProfileRoutes(app: FastifyInstance, ctx: AppContext) {
  app.get("/api/v1/profiles/resolve/:handle", async (request, reply) => {
    const viewer = requireAuth(request);
    const { handle } = z
      .object({ handle: z.string().min(1).max(80) })
      .parse(request.params);
    const resolved = await ctx.profiles.resolveProfileHandle(handle);
    if (!resolved) {
      return reply.status(404).send({
        error: { code: "NOT_FOUND", message: "Profile not found" },
      });
    }
    const canView = await ctx.profiles.canViewProfileAsync(
      resolved.user,
      viewer.id,
    );
    if (!canView) {
      return reply.status(404).send({
        error: { code: "NOT_FOUND", message: "Profile not found" },
      });
    }
    return {
      data: {
        userId: resolved.user.id,
        canonicalHandle: resolved.canonicalHandle,
        redirected: resolved.redirected,
      },
    };
  });

  app.get("/api/v1/users/:userId/profile", async (request) => {
    const viewer = requireAuth(request);
    const { userId } = z
      .object({ userId: z.string().uuid() })
      .parse(request.params);

    const profile = await ctx.profiles.getPublicProfile(userId, viewer.id);
    return { data: profile };
  });

  app.get("/api/v1/users/:userId/avatar", async (request, reply) => {
    const viewer = requireAuth(request);
    const { userId } = z
      .object({ userId: z.string().uuid() })
      .parse(request.params);

    const subject = await ctx.profiles.findById(userId);
    if (!subject || !subject.avatarFileId) {
      return reply.status(404).send({
        error: { code: "NOT_FOUND", message: "Avatar not found" },
      });
    }

    const canView = await ctx.profiles.canViewProfileAsync(subject, viewer.id);
    if (!canView) {
      return reply.status(404).send({
        error: { code: "NOT_FOUND", message: "Avatar not found" },
      });
    }

    const file = await ctx.files.getFile(subject.avatarFileId);
    const { stream } = await ctx.files.getStream(subject.avatarFileId);
    reply.header("Content-Type", file.mediaType ?? "application/octet-stream");
    reply.header("Content-Length", file.size);
    reply.header("X-Content-Type-Options", "nosniff");
    reply.header("Cache-Control", "private, max-age=300");
    return reply.send(stream);
  });

  app.get("/api/v1/federation/readiness", async (request) => {
    const user = requireAuth(request);
    const [instanceEnabled, row] = await Promise.all([
      ctx.federationPolicy.isInstanceEnabled(),
      ctx.db.query.users.findFirst({
        where: (u, { eq: eqFn }) => eqFn(u.id, user.id),
        columns: { socialVisibility: true, federationEnabled: true },
      }),
    ]);
    return {
      data: {
        instanceEnabled,
        socialVisibility: row?.socialVisibility ?? "local",
        federationEnabled: row?.federationEnabled ?? false,
      },
    };
  });

  app.get("/api/v1/auth/me/profile", async (request) => {
    const user = requireAuth(request);
    const row = await ctx.db.query.users.findFirst({
      where: (u, { eq: eqFn }) => eqFn(u.id, user.id),
    });
    if (!row) throw new UnauthorizedError("User not found");
    return { data: await ctx.profiles.getSelfProfile(row) };
  });

  app.patch("/api/v1/auth/me", async (request) => {
    const user = requireAuth(request);
    const body = z
      .object({
        displayName: profileDisplayNameSchema,
        locale: z.enum(["en", "en-GB", "fr", "de"]).optional(),
        bio: profileBioSchema,
        profileVisibility: profileVisibilitySchema.optional(),
        socialVisibility: z.enum(["private", "local", "federated"]).optional(),
        federationEnabled: z.boolean().optional(),
        avatarFileId: z.string().uuid().nullable().optional(),
        profileJson: z.record(z.string(), z.unknown()).optional(),
      })
      .parse(request.body);

    const updated = await ctx.profiles.updateProfile(user.id, body);
    if (!updated) throw new UnauthorizedError("User not found");

    const sessionUser = await ctx.auth.resolveSession(
      request.cookies[ctx.auth.cookieName],
    );
    const hasPassword = await ctx.auth.userHasPassword(user.id);
    return {
      data: {
        user: serializeSessionUser(sessionUser, hasPassword, updated.theme),
        profile: await ctx.profiles.getSelfProfile(updated),
      },
    };
  });

  app.post(
    "/api/v1/auth/me/avatar",
    AVATAR_UPLOAD_RATE_LIMIT,
    async (request) => {
      const user = requireAuth(request);
      const file = await request.file();
      if (!file) {
        throw new ValidationError("Avatar file is required");
      }

      const buffer = await file.toBuffer();
      const fileId = await ctx.profiles.uploadAvatar(
        user.id,
        buffer,
        file.mimetype,
      );
      const row = await ctx.db.query.users.findFirst({
        where: (u, { eq: eqFn }) => eqFn(u.id, user.id),
      });
      if (!row) throw new UnauthorizedError("User not found");

      return {
        data: {
          avatarFileId: fileId,
          avatarUrl: ctx.profiles.selfAvatarUrl(fileId),
          profile: await ctx.profiles.getSelfProfile(row),
        },
      };
    },
  );

  app.delete(
    "/api/v1/auth/me/avatar",
    AVATAR_UPLOAD_RATE_LIMIT,
    async (request) => {
      const user = requireAuth(request);
      const updated = await ctx.profiles.removeAvatar(user.id);
      if (!updated) throw new UnauthorizedError("User not found");
      return {
        data: {
          avatarFileId: null,
          avatarUrl: null,
          profile: await ctx.profiles.getSelfProfile(updated),
        },
      };
    },
  );

  app.get("/api/v1/auth/me/avatar", async (request, reply) => {
    const user = requireAuth(request);
    const row = await ctx.db.query.users.findFirst({
      where: (u, { eq: eqFn }) => eqFn(u.id, user.id),
    });
    if (!row?.avatarFileId) {
      return reply.status(404).send({
        error: { code: "NOT_FOUND", message: "Avatar not found" },
      });
    }

    const file = await ctx.files.getFile(row.avatarFileId);
    const { stream } = await ctx.files.getStream(row.avatarFileId);
    reply.header("Content-Type", file.mediaType ?? "application/octet-stream");
    reply.header("Content-Length", file.size);
    reply.header("X-Content-Type-Options", "nosniff");
    reply.header("Cache-Control", "private, max-age=300");
    return reply.send(stream);
  });
}
