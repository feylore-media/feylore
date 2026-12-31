import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { AppContext } from "../context.js";
import { requireAuth } from "./auth-hooks.js";
import { PERMISSIONS } from "../../shared/permissions.js";
import { AppError, ValidationError } from "../../shared/errors.js";
import {
  readingProgressQuerySchema,
  readingProgressUpdateSchema,
} from "../../shared/reading-progress.js";
import { ensureProgressSyncEnabled } from "../modules/reading-progress/sync-preference.js";

const readingProgressPutSchema = readingProgressUpdateSchema.extend({
  representationId: z.string().uuid(),
});

function readingPermission(workType: string, write: boolean) {
  if (workType === "comic")
    return write ? PERMISSIONS.COMICS_WRITE : PERMISSIONS.COMICS_READ;
  if (workType === "book")
    return write ? PERMISSIONS.BOOKS_WRITE : PERMISSIONS.BOOKS_READ;
  if (workType === "audiobook")
    return write ? PERMISSIONS.AUDIOBOOKS_WRITE : PERMISSIONS.AUDIOBOOKS_READ;
  throw new ValidationError(
    "Reading progress is not available for this work type",
  );
}

export async function registerReadingProgressRoutes(
  app: FastifyInstance,
  ctx: AppContext,
) {
  app.get("/api/v1/representations/:id/reading-progress", async (request) => {
    const user = requireAuth(request);
    const { id } = request.params as { id: string };
    const work = await ctx.readingProgress.ensureRepresentationAccess(
      user.id,
      id,
    );
    ctx.authz.require(user, readingPermission(work.workType, false));
    const progress = await ctx.readingProgress.getProgress(user.id, id);
    return { data: progress };
  });

  app.put("/api/v1/representations/:id/reading-progress", async (request) => {
    const user = requireAuth(request);
    await ensureProgressSyncEnabled(ctx.db, user.id);
    const { id } = request.params as { id: string };
    const work = await ctx.readingProgress.ensureRepresentationAccess(
      user.id,
      id,
    );
    ctx.authz.require(user, readingPermission(work.workType, true));
    const body = readingProgressUpdateSchema.parse(request.body);
    const result = await ctx.readingProgress.setProgress(user.id, id, body);
    if (!result.accepted) {
      throw new AppError("STALE_PROGRESS", "Stale progress", 409, {
        current: result.current,
      });
    }
    return {
      data: {
        accepted: true,
        idempotent: "idempotent" in result ? result.idempotent : false,
        progress: result.progress,
      },
    };
  });

  app.get("/api/v1/reading-progress", async (request) => {
    const user = requireAuth(request);
    const query = readingProgressQuerySchema.parse(request.query);
    if (query.representationId) {
      const work = await ctx.readingProgress.ensureRepresentationAccess(
        user.id,
        query.representationId,
      );
      ctx.authz.require(user, readingPermission(work.workType, false));
      const progress = await ctx.readingProgress.getProgress(
        user.id,
        query.representationId,
      );
      return { data: progress };
    }
    if (query.workType && query.workId) {
      ctx.authz.require(user, readingPermission(query.workType, false));
      const items = await ctx.readingProgress.listProgressForWork(
        user.id,
        query.workType,
        query.workId,
      );
      return { data: items };
    }
    throw new ValidationError(
      "Provide representationId or workType and workId",
    );
  });

  app.put("/api/v1/reading-progress", async (request) => {
    const user = requireAuth(request);
    await ensureProgressSyncEnabled(ctx.db, user.id);
    const body = readingProgressPutSchema.parse(request.body);
    const work = await ctx.readingProgress.ensureRepresentationAccess(
      user.id,
      body.representationId,
    );
    ctx.authz.require(user, readingPermission(work.workType, true));
    const { representationId, ...update } = body;
    const result = await ctx.readingProgress.setProgress(
      user.id,
      representationId,
      update,
    );
    if (!result.accepted) {
      throw new AppError("STALE_PROGRESS", "Stale progress", 409, {
        current: result.current,
      });
    }
    return {
      data: {
        accepted: true,
        idempotent: "idempotent" in result ? result.idempotent : false,
        progress: result.progress,
      },
    };
  });
}
