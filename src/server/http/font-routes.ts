/**
 * Font registry HTTP routes.
 *
 * Covers font listing, upload, serving, admin management, user contributions,
 * and reader typography preferences.
 */

import type { FastifyInstance } from "fastify";
import { z } from "zod";
import os from "node:os";
import fs from "node:fs/promises";
import path from "node:path";
import { createWriteStream } from "node:fs";
import { pipeline } from "node:stream/promises";
import type { AppContext } from "../context.js";
import { requireAuth } from "./auth-hooks.js";
import { PERMISSIONS } from "../../shared/permissions.js";
import {
  ForbiddenError,
  ValidationError,
} from "../../shared/errors.js";
import {
  fontPolicyUpdateSchema,
  readerTypographyUpdateSchema,
  workReaderPreferencesUpdateSchema,
} from "../../shared/fonts.js";
import { generateId } from "../security/crypto.js";

export function registerFontRoutes(app: FastifyInstance, ctx: AppContext) {
  // =========================================================================
  // Public font listing (auth required)
  // =========================================================================

  app.get("/api/v1/fonts", async (request) => {
    const user = requireAuth(request);
    const query = z
      .object({
        includeDisabled: z
          .enum(["true", "false"])
          .transform((v) => v === "true")
          .optional(),
        includeFaces: z
          .enum(["true", "false"])
          .transform((v) => v === "true")
          .optional(),
        q: z.string().max(200).optional(),
        cursor: z.string().uuid().optional(),
        limit: z.coerce.number().int().min(1).max(200).optional(),
      })
      .parse(request.query);

    const data = await ctx.fonts.listFonts({
      viewerUserId: user.id,
      includeDisabled: query.includeDisabled,
      includeFaces: query.includeFaces ?? true,
      q: query.q,
      cursor: query.cursor,
      limit: query.limit,
    });
    return { data };
  });

  // =========================================================================
  // Font upload
  // =========================================================================

  app.post(
    "/api/v1/fonts/uploads",
    {
      config: {
        rateLimit: { max: 10, timeWindow: "1 minute" },
      },
    },
    async (request, reply) => {
      const user = requireAuth(request);

      // Authorization: FONTS_MANAGE or (FONTS_UPLOAD + policy enabled).
      const hasManage = user.permissions.has(PERMISSIONS.FONTS_MANAGE);
      const hasUpload = user.permissions.has(PERMISSIONS.FONTS_UPLOAD);
      if (!hasManage && !hasUpload) {
        throw new ForbiddenError("Font upload permission required");
      }

      const kind = hasManage ? "administrator" : "user";

      // If user-kind, verify policy allows user uploads.
      if (kind === "user") {
        const policy = await ctx.fonts.getPolicy();
        if (!policy.userUploadsEnabled) {
          throw new ForbiddenError("Font uploads are not currently enabled");
        }
      }

      // Stream multipart files to temp directory.
      const policy = await ctx.fonts.getPolicy();
      const tempDir = await fs.mkdtemp(
        path.join(os.tmpdir(), "feylore-fonts-"),
      );

      const files: Array<{ originalName: string; tempPath: string }> = [];

      try {
        const parts = request.parts({
          limits: {
            fileSize: policy.maxFileBytes,
            files: policy.maxFilesPerUpload,
          },
        });

        for await (const part of parts) {
          if (part.type !== "file") continue;

          const tempPath = path.join(tempDir, `${generateId()}.font`);
          const ws = createWriteStream(tempPath);
          await pipeline(part.file, ws);

          if (part.file.truncated) {
            throw new ValidationError(
              `File "${part.filename}" exceeds the maximum size of ${policy.maxFileBytes} bytes`,
            );
          }

          files.push({
            originalName: part.filename ?? "unknown",
            tempPath,
          });
        }

        if (files.length === 0) {
          throw new ValidationError("No font files provided");
        }

        const result = await ctx.fonts.uploadBatch({
          actorUserId: user.id,
          kind,
          files,
        });

        return reply.status(200).send({ data: result });
      } finally {
        // Cleanup temp dir (service also cleans individual temp files).
        fs.rm(tempDir, { recursive: true, force: true }).catch(() => {});
      }
    },
  );

  // =========================================================================
  // Serve built-in font (PUBLIC — immutable cache)
  // =========================================================================

  app.get("/api/v1/fonts/builtin/:checksum", async (request, reply) => {
    const { checksum } = z
      .object({ checksum: z.string().regex(/^[a-f0-9]{64}$/) })
      .parse(request.params);

    const result = await ctx.fonts.serveBuiltin(checksum);

    reply.header("Content-Type", result.mediaType);
    reply.header("Content-Length", result.byteSize);
    reply.header(
      "Cache-Control",
      "public, max-age=31536000, immutable",
    );
    reply.header("ETag", `"${result.checksum}"`);

    const { createReadStream: crs } = await import("node:fs");
    return reply.send(crs(result.path));
  });

  // =========================================================================
  // Serve uploaded font face (auth required, private caching)
  // =========================================================================

  app.get("/api/v1/fonts/faces/:faceId", async (request, reply) => {
    requireAuth(request);
    const { faceId } = z
      .object({ faceId: z.string().uuid() })
      .parse(request.params);

    const result = await ctx.fonts.serveFace(faceId);

    reply.header("Content-Type", result.mediaType);
    reply.header("Cache-Control", "private, no-cache");
    reply.header("ETag", `"${result.checksum}"`);

    // ETag-based conditional request.
    const ifNoneMatch = request.headers["if-none-match"];
    if (ifNoneMatch === `"${result.checksum}"`) {
      return reply.status(304).send();
    }

    if (result.kind === "builtin") {
      reply.header("Content-Length", result.byteSize);
      const { createReadStream: crs } = await import("node:fs");
      return reply.send(crs(result.path));
    }

    const { stream } = await ctx.files.getStream(result.fileId);
    reply.header("Content-Length", result.byteSize);
    return reply.send(stream);
  });

  // =========================================================================
  // Admin: Policy
  // =========================================================================

  app.get("/api/v1/admin/fonts/policy", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.FONTS_MANAGE);
    return { data: await ctx.fonts.getPolicy() };
  });

  app.patch("/api/v1/admin/fonts/policy", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.FONTS_MANAGE);
    const body = fontPolicyUpdateSchema.parse(request.body);
    const data = await ctx.fonts.updatePolicy(body, user.id, request.ip);
    return { data };
  });

  // =========================================================================
  // Admin: Font listing
  // =========================================================================

  app.get("/api/v1/admin/fonts", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.FONTS_MANAGE);
    return { data: await ctx.fonts.listAdminFonts() };
  });

  // =========================================================================
  // Admin: Family management
  // =========================================================================

  app.patch("/api/v1/admin/fonts/families/:id", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.FONTS_MANAGE);
    const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
    const body = z
      .object({
        displayLabel: z.string().min(1).max(200).optional(),
        status: z.enum(["active", "disabled"]).optional(),
      })
      .strict()
      .parse(request.body);
    const data = await ctx.fonts.updateFamily(id, body, user.id, request.ip);
    return { data };
  });

  app.get("/api/v1/admin/fonts/families/:id/impact", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.FONTS_MANAGE);
    const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
    return { data: await ctx.fonts.getFamilyImpact(id) };
  });

  app.delete("/api/v1/admin/fonts/families/:id", async (request, reply) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.FONTS_MANAGE);
    const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
    await ctx.fonts.deleteFamily(id, user.id, request.ip);
    return reply.status(204).send();
  });

  // =========================================================================
  // User contributions
  // =========================================================================

  app.get("/api/v1/fonts/my-contributions", async (request) => {
    const user = requireAuth(request);
    return { data: await ctx.fonts.listMyContributions(user.id) };
  });

  app.delete(
    "/api/v1/fonts/my-contributions/:id",
    async (request, reply) => {
      const user = requireAuth(request);
      const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
      await ctx.fonts.removeMyContribution(user.id, id);
      return reply.status(204).send();
    },
  );

  // =========================================================================
  // Reader typography (global)
  // =========================================================================

  app.get("/api/v1/settings/reader/typography", async (request) => {
    const user = requireAuth(request);
    return { data: await ctx.readerTypography.getTypography(user.id) };
  });

  app.put("/api/v1/settings/reader/typography", async (request) => {
    const user = requireAuth(request);
    const body = readerTypographyUpdateSchema.parse(request.body);
    const data = await ctx.readerTypography.putTypography(user.id, body);
    return { data };
  });

  // =========================================================================
  // Per-work reader preferences
  // =========================================================================

  app.get(
    "/api/v1/books/:slug/reader-preferences",
    async (request) => {
      const user = requireAuth(request);
      const { slug } = request.params as { slug: string };
      const book = await ctx.books.getBookByRef(slug);
      await ctx.books.ensureUserAccess(user.id, book.id);
      return {
        data: await ctx.readerTypography.getWorkPreferences(
          user.id,
          "book",
          book.id,
        ),
      };
    },
  );

  app.put(
    "/api/v1/books/:slug/reader-preferences",
    async (request) => {
      const user = requireAuth(request);
      const { slug } = request.params as { slug: string };
      const book = await ctx.books.getBookByRef(slug);
      await ctx.books.ensureUserAccess(user.id, book.id);
      const body = workReaderPreferencesUpdateSchema.parse(request.body);
      return {
        data: await ctx.readerTypography.putWorkPreferences(
          user.id,
          "book",
          book.id,
          body,
        ),
      };
    },
  );

  app.delete(
    "/api/v1/books/:slug/reader-preferences",
    async (request, reply) => {
      const user = requireAuth(request);
      const { slug } = request.params as { slug: string };
      const book = await ctx.books.getBookByRef(slug);
      await ctx.books.ensureUserAccess(user.id, book.id);
      await ctx.readerTypography.deleteWorkPreferences(
        user.id,
        "book",
        book.id,
      );
      return reply.status(204).send();
    },
  );
}
