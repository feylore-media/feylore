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
import { usernameSchema } from "../../shared/username.js";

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
    username: sessionUser.username,
    displayName: sessionUser.displayName,
    locale: sessionUser.locale,
    theme,
    permissions: [...sessionUser.permissions],
    roleNames: sessionUser.roleNames,
    hasPassword,
  };
}

export function registerProfileRoutes(app: FastifyInstance, ctx: AppContext) {
  app.get("/api/v1/profiles/:username", async (request) => {
    const { username } = z
      .object({ username: z.string().min(1) })
      .parse(request.params);

    const viewerId = request.user?.id ?? null;
    if (!viewerId) {
      throw new UnauthorizedError("Sign in to view profiles");
    }

    const profile = await ctx.profiles.getPublicProfile(username, viewerId);
    return { data: profile };
  });

  app.get("/api/v1/profiles/:username/avatar", async (request, reply) => {
    const viewer = requireAuth(request);
    const { username } = z
      .object({ username: z.string().min(1) })
      .parse(request.params);

    const subject = await ctx.profiles.findByUsername(username);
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
        columns: { socialVisibility: true },
      }),
    ]);
    return {
      data: {
        instanceEnabled,
        socialVisibility: row?.socialVisibility ?? "local",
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
        avatarFileId: z.string().uuid().nullable().optional(),
        profileJson: z.record(z.string(), z.unknown()).optional(),
      })
      .parse(request.body);

    const updated = await ctx.profiles.updateProfile(user.id, body);
    if (!updated) throw new UnauthorizedError("User not found");

    if (body.socialVisibility !== undefined) {
      const current = await ctx.db.query.users.findFirst({
        where: (u, { eq: eqFn }) => eqFn(u.id, user.id),
        columns: { socialVisibility: true },
      });
      if (current && current.socialVisibility !== body.socialVisibility) {
        const { eq: eqFn, sql: sqlFn } = await import("drizzle-orm");
        const schemaMod = await import("../db/schema.js");
        await ctx.db
          .update(schemaMod.users)
          .set({
            socialVisibility: body.socialVisibility,
            federationAuthzRevision: sqlFn`${schemaMod.users.federationAuthzRevision} + 1`,
            updatedAt: new Date(),
          })
          .where(eqFn(schemaMod.users.id, user.id));
      }
    }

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

  app.patch("/api/v1/auth/me/username", async (request) => {
    const user = requireAuth(request);
    const body = z.object({ username: usernameSchema }).parse(request.body);

    const updated = await ctx.profiles.changeUsername(user.id, body.username);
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
