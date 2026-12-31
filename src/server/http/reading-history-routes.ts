import type { FastifyInstance } from "fastify";
import type { AppContext } from "../context.js";
import { requireAuth, requireExpectedAccountMatch } from "./auth-hooks.js";
import { PERMISSIONS } from "../../shared/permissions.js";
import {
  manualReadingPositionSchema,
  readingOccurrenceCreateSchema,
  readingStatusUpdateSchema,
} from "../../shared/reading-history.js";
import {
  readingJournalEntryCreateSchema,
  readingJournalEntryUpdateSchema,
} from "../../shared/reading-journal.js";

async function bookForUser(ctx: AppContext, userId: string, slug: string) {
  const book = await ctx.books.getBookByRef(slug);
  await ctx.books.ensureUserAccess(userId, book.id);
  return book;
}

async function comicForUser(ctx: AppContext, userId: string, ref: string) {
  return ctx.comics.getForUser(userId, ref);
}

export async function registerReadingHistoryRoutes(
  app: FastifyInstance,
  ctx: AppContext,
) {
  app.get("/api/v1/comics/:ref/reading-history", async (request) => {
    const user = requireAuth(request);
    requireExpectedAccountMatch(request, user.id);
    ctx.authz.require(user, PERMISSIONS.COMICS_READ);
    const { ref } = request.params as { ref: string };
    const comic = await comicForUser(ctx, user.id, ref);
    return {
      data: await ctx.readingHistory.getHistory(user.id, "comic", comic.id),
    };
  });

  app.put("/api/v1/comics/:ref/reading-status", async (request) => {
    const user = requireAuth(request);
    requireExpectedAccountMatch(request, user.id);
    ctx.authz.require(user, PERMISSIONS.COMICS_WRITE);
    const { ref } = request.params as { ref: string };
    const comic = await comicForUser(ctx, user.id, ref);
    const body = readingStatusUpdateSchema.parse(request.body);
    return {
      data: await ctx.readingHistory.setStatus(
        user.id,
        { workType: "comic", workId: comic.id },
        body.status,
      ),
    };
  });

  app.post(
    "/api/v1/comics/:ref/reading-history/occurrences",
    async (request, reply) => {
      const user = requireAuth(request);
      requireExpectedAccountMatch(request, user.id);
      ctx.authz.require(user, PERMISSIONS.COMICS_WRITE);
      const { ref } = request.params as { ref: string };
      const comic = await comicForUser(ctx, user.id, ref);
      const body = readingOccurrenceCreateSchema.parse(request.body);
      const data = await ctx.readingHistory.createOccurrence(
        user.id,
        { workType: "comic", workId: comic.id },
        body,
      );
      reply.status(201);
      return { data };
    },
  );

  app.post("/api/v1/comics/:ref/reading-positions", async (request) => {
    const user = requireAuth(request);
    requireExpectedAccountMatch(request, user.id);
    ctx.authz.require(user, PERMISSIONS.COMICS_WRITE);
    const { ref } = request.params as { ref: string };
    const comic = await comicForUser(ctx, user.id, ref);
    const body = manualReadingPositionSchema.parse(request.body);
    return {
      data: await ctx.readingHistory.recordManualPosition(
        user.id,
        { workType: "comic", workId: comic.id },
        body,
      ),
    };
  });

  app.get("/api/v1/comics/:ref/journal-entries", async (request) => {
    const user = requireAuth(request);
    requireExpectedAccountMatch(request, user.id);
    ctx.authz.require(user, PERMISSIONS.COMICS_READ);
    const { ref } = request.params as { ref: string };
    const comic = await comicForUser(ctx, user.id, ref);
    return {
      data: await ctx.readingJournal.list(user.id, {
        workType: "comic",
        workId: comic.id,
      }),
    };
  });

  app.post("/api/v1/comics/:ref/journal-entries", async (request, reply) => {
    const user = requireAuth(request);
    requireExpectedAccountMatch(request, user.id);
    ctx.authz.require(user, PERMISSIONS.COMICS_WRITE);
    const { ref } = request.params as { ref: string };
    const comic = await comicForUser(ctx, user.id, ref);
    const body = readingJournalEntryCreateSchema.parse(request.body);
    const data = await ctx.readingJournal.create(
      user.id,
      { workType: "comic", workId: comic.id },
      body,
    );
    reply.status(201);
    return { data };
  });

  app.patch("/api/v1/comics/:ref/journal-entries/:entryId", async (request) => {
    const user = requireAuth(request);
    requireExpectedAccountMatch(request, user.id);
    ctx.authz.require(user, PERMISSIONS.COMICS_WRITE);
    const { ref, entryId } = request.params as { ref: string; entryId: string };
    const comic = await comicForUser(ctx, user.id, ref);
    const body = readingJournalEntryUpdateSchema.parse(request.body);
    return {
      data: await ctx.readingJournal.update(
        user.id,
        { workType: "comic", workId: comic.id },
        entryId,
        body,
      ),
    };
  });

  app.delete(
    "/api/v1/comics/:ref/journal-entries/:entryId",
    async (request) => {
      const user = requireAuth(request);
      requireExpectedAccountMatch(request, user.id);
      ctx.authz.require(user, PERMISSIONS.COMICS_WRITE);
      const { ref, entryId } = request.params as {
        ref: string;
        entryId: string;
      };
      const comic = await comicForUser(ctx, user.id, ref);
      await ctx.readingJournal.delete(
        user.id,
        { workType: "comic", workId: comic.id },
        entryId,
      );
      return { data: { ok: true } };
    },
  );

  app.get("/api/v1/books/:slug/reading-history", async (request) => {
    const user = requireAuth(request);
    requireExpectedAccountMatch(request, user.id);
    ctx.authz.require(user, PERMISSIONS.BOOKS_READ);
    const { slug } = request.params as { slug: string };
    const book = await bookForUser(ctx, user.id, slug);
    return {
      data: await ctx.readingHistory.getHistory(user.id, "book", book.id),
    };
  });

  app.put("/api/v1/books/:slug/reading-status", async (request) => {
    const user = requireAuth(request);
    requireExpectedAccountMatch(request, user.id);
    ctx.authz.require(user, PERMISSIONS.BOOKS_READ);
    const { slug } = request.params as { slug: string };
    const book = await bookForUser(ctx, user.id, slug);
    const body = readingStatusUpdateSchema.parse(request.body);
    return {
      data: await ctx.readingHistory.setStatus(
        user.id,
        {
          workType: "book",
          workId: book.id,
        },
        body.status,
      ),
    };
  });

  app.post(
    "/api/v1/books/:slug/reading-history/occurrences",
    async (request, reply) => {
      const user = requireAuth(request);
      requireExpectedAccountMatch(request, user.id);
      ctx.authz.require(user, PERMISSIONS.BOOKS_READ);
      const { slug } = request.params as { slug: string };
      const book = await bookForUser(ctx, user.id, slug);
      const body = readingOccurrenceCreateSchema.parse(request.body);
      const data = await ctx.readingHistory.createOccurrence(
        user.id,
        { workType: "book", workId: book.id },
        body,
      );
      reply.status(201);
      return { data };
    },
  );

  app.post("/api/v1/books/:slug/reading-positions", async (request) => {
    const user = requireAuth(request);
    requireExpectedAccountMatch(request, user.id);
    ctx.authz.require(user, PERMISSIONS.BOOKS_READ);
    const { slug } = request.params as { slug: string };
    const book = await bookForUser(ctx, user.id, slug);
    const body = manualReadingPositionSchema.parse(request.body);
    return {
      data: await ctx.readingHistory.recordManualPosition(
        user.id,
        { workType: "book", workId: book.id },
        body,
      ),
    };
  });

  app.get("/api/v1/books/:slug/journal-entries", async (request) => {
    const user = requireAuth(request);
    requireExpectedAccountMatch(request, user.id);
    ctx.authz.require(user, PERMISSIONS.BOOKS_READ);
    const { slug } = request.params as { slug: string };
    const book = await bookForUser(ctx, user.id, slug);
    return {
      data: await ctx.readingJournal.list(user.id, {
        workType: "book",
        workId: book.id,
      }),
    };
  });

  app.post("/api/v1/books/:slug/journal-entries", async (request, reply) => {
    const user = requireAuth(request);
    requireExpectedAccountMatch(request, user.id);
    ctx.authz.require(user, PERMISSIONS.BOOKS_READ);
    const { slug } = request.params as { slug: string };
    const book = await bookForUser(ctx, user.id, slug);
    const body = readingJournalEntryCreateSchema.parse(request.body);
    const data = await ctx.readingJournal.create(
      user.id,
      { workType: "book", workId: book.id },
      body,
    );
    reply.status(201);
    return { data };
  });

  app.patch("/api/v1/books/:slug/journal-entries/:entryId", async (request) => {
    const user = requireAuth(request);
    requireExpectedAccountMatch(request, user.id);
    ctx.authz.require(user, PERMISSIONS.BOOKS_READ);
    const { slug, entryId } = request.params as {
      slug: string;
      entryId: string;
    };
    const book = await bookForUser(ctx, user.id, slug);
    const body = readingJournalEntryUpdateSchema.parse(request.body);
    return {
      data: await ctx.readingJournal.update(
        user.id,
        { workType: "book", workId: book.id },
        entryId,
        body,
      ),
    };
  });

  app.delete(
    "/api/v1/books/:slug/journal-entries/:entryId",
    async (request) => {
      const user = requireAuth(request);
      requireExpectedAccountMatch(request, user.id);
      ctx.authz.require(user, PERMISSIONS.BOOKS_READ);
      const { slug, entryId } = request.params as {
        slug: string;
        entryId: string;
      };
      const book = await bookForUser(ctx, user.id, slug);
      await ctx.readingJournal.delete(
        user.id,
        { workType: "book", workId: book.id },
        entryId,
      );
      return { data: { ok: true } };
    },
  );
}
