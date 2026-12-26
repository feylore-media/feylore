import type { FastifyInstance } from "fastify";
import { z } from "zod";
import {
  comicListQuerySchema,
  comicSeriesListQuerySchema,
  comicStoryArcListQuerySchema,
  comicCreateSchema,
  comicMissingIssueCreateSchema,
  comicCollectionEntryCreateSchema,
} from "../../shared/comics.js";
import { PERMISSIONS } from "../../shared/permissions.js";
import { NotFoundError, ValidationError } from "../../shared/errors.js";
import { annotationCreateSchema, annotationUpdateSchema, bookmarkCreateSchema } from "../../shared/books.js";
import type { AppContext } from "../context.js";
import { requireAuth, requireExpectedAccountMatch } from "./auth-hooks.js";

export function registerComicsRoutes(app: FastifyInstance, ctx: AppContext) {
  app.post("/api/v1/comics", async (request, reply) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.COMICS_WRITE);
    const body = comicCreateSchema.parse(request.body);
    const result = await ctx.comics.createForUser(user.id, body);
    reply.status(result.deduplicated ? 200 : 201);
    return { data: result };
  });

  app.get("/api/v1/comics/:ref/bookmarks", async (request) => {
    const user = requireAuth(request);
    requireExpectedAccountMatch(request, user.id);
    ctx.authz.require(user, PERMISSIONS.COMICS_READ);
    const { ref } = z.object({ ref: z.string().min(1).max(250) }).parse(request.params);
    const comic = await ctx.comics.getForUser(user.id, ref);
    return { data: await ctx.userState.listBookmarks(user.id, "comic", comic.id) };
  });
  app.post("/api/v1/comics/:ref/bookmarks", async (request, reply) => {
    const user = requireAuth(request);
    requireExpectedAccountMatch(request, user.id);
    ctx.authz.require(user, PERMISSIONS.COMICS_WRITE);
    const { ref } = z.object({ ref: z.string().min(1).max(250) }).parse(request.params);
    const comic = await ctx.comics.getForUser(user.id, ref);
    const body = bookmarkCreateSchema.parse(request.body);
    const bookmark = await ctx.userState.createBookmark(user.id, "comic", comic.id, body);
    reply.status(201);
    return { data: bookmark };
  });
  app.delete("/api/v1/comics/:ref/bookmarks/:bookmarkId", async (request) => {
    const user = requireAuth(request);
    requireExpectedAccountMatch(request, user.id);
    ctx.authz.require(user, PERMISSIONS.COMICS_WRITE);
    const { ref, bookmarkId } = z.object({ ref: z.string().min(1).max(250), bookmarkId: z.string().uuid() }).parse(request.params);
    await ctx.comics.getForUser(user.id, ref);
    await ctx.userState.deleteBookmark(user.id, bookmarkId);
    return { data: { ok: true } };
  });

  app.get("/api/v1/comics/:ref/annotations", async (request) => {
    const user = requireAuth(request);
    requireExpectedAccountMatch(request, user.id);
    ctx.authz.require(user, PERMISSIONS.COMICS_READ);
    const { ref } = z.object({ ref: z.string().min(1).max(250) }).parse(request.params);
    const comic = await ctx.comics.getForUser(user.id, ref);
    return { data: await ctx.userState.listAnnotations(user.id, "comic", comic.id) };
  });
  app.post("/api/v1/comics/:ref/annotations", async (request, reply) => {
    const user = requireAuth(request);
    requireExpectedAccountMatch(request, user.id);
    ctx.authz.require(user, PERMISSIONS.COMICS_WRITE);
    const { ref } = z.object({ ref: z.string().min(1).max(250) }).parse(request.params);
    const comic = await ctx.comics.getForUser(user.id, ref);
    const body = annotationCreateSchema.parse(request.body);
    const annotation = await ctx.userState.createAnnotation(user.id, "comic", comic.id, body);
    reply.status(201);
    return { data: annotation };
  });
  app.patch("/api/v1/comics/:ref/annotations/:annotationId", async (request) => {
    const user = requireAuth(request);
    requireExpectedAccountMatch(request, user.id);
    ctx.authz.require(user, PERMISSIONS.COMICS_WRITE);
    const { ref, annotationId } = z.object({ ref: z.string().min(1).max(250), annotationId: z.string().uuid() }).parse(request.params);
    await ctx.comics.getForUser(user.id, ref);
    const body = annotationUpdateSchema.parse(request.body);
    return { data: await ctx.userState.updateAnnotation(user.id, annotationId, body) };
  });
  app.delete("/api/v1/comics/:ref/annotations/:annotationId", async (request) => {
    const user = requireAuth(request);
    requireExpectedAccountMatch(request, user.id);
    ctx.authz.require(user, PERMISSIONS.COMICS_WRITE);
    const { ref, annotationId } = z.object({ ref: z.string().min(1).max(250), annotationId: z.string().uuid() }).parse(request.params);
    await ctx.comics.getForUser(user.id, ref);
    await ctx.userState.deleteAnnotation(user.id, annotationId);
    return { data: { ok: true } };
  });

  app.head("/api/v1/comics/:comicId/representations/:representationId/content", async (request, reply) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.COMICS_READ);
    ctx.authz.require(user, PERMISSIONS.FILES_STREAM);
    const { comicId, representationId } = z.object({
      comicId: z.string().regex(/^[a-z0-9]{6}$/),
      representationId: z.string().uuid(),
    }).parse(request.params);
    const file = await ctx.comics.getPdfFile(user.id, comicId, representationId);
    reply.header("Content-Type", "application/pdf");
    reply.header("Content-Length", file.size);
    reply.header("Accept-Ranges", "bytes");
    reply.header("ETag", `"${file.checksum ?? file.id}"`);
    reply.header("Cache-Control", "private, max-age=300, must-revalidate");
    return reply.send();
  });

  app.get("/api/v1/comics/:comicId/representations/:representationId/content", async (request, reply) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.COMICS_READ);
    ctx.authz.require(user, PERMISSIONS.FILES_STREAM);
    const { comicId, representationId } = z.object({
      comicId: z.string().regex(/^[a-z0-9]{6}$/),
      representationId: z.string().uuid(),
    }).parse(request.params);
    const file = await ctx.comics.getPdfFile(user.id, comicId, representationId);
    const range = parseByteRange(request.headers.range, file.size);
    reply.header("Content-Type", "application/pdf");
    reply.header("Accept-Ranges", "bytes");
    reply.header("ETag", `"${file.checksum ?? file.id}"`);
    reply.header("Cache-Control", "private, max-age=300, must-revalidate");
    reply.header("X-Content-Type-Options", "nosniff");
    if (range === "invalid") {
      reply.header("Content-Range", `bytes */${file.size}`);
      return reply.status(416).send({ error: { code: "RANGE_NOT_SATISFIABLE", message: "Invalid range" } });
    }
    if (range) {
      const { stream } = await ctx.files.getStream(file.id, range);
      reply.status(206);
      reply.header("Content-Range", `bytes ${range.start}-${range.end}/${file.size}`);
      reply.header("Content-Length", range.end - range.start + 1);
      return reply.send(stream);
    }
    const { stream } = await ctx.files.getStream(file.id);
    reply.header("Content-Length", file.size);
    return reply.send(stream);
  });

  app.get("/api/v1/comics/:comicId/representations/:representationId/pages", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.COMICS_READ);
    ctx.authz.require(user, PERMISSIONS.FILES_STREAM);
    const { comicId, representationId } = z.object({
      comicId: z.string().regex(/^[a-z0-9]{6}$/),
      representationId: z.string().uuid(),
    }).parse(request.params);
    return { data: await ctx.comics.getPageManifest(user.id, comicId, representationId) };
  });

  app.get("/api/v1/comics/:comicId/representations/:representationId/pages/:pageIndex", async (request, reply) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.COMICS_READ);
    ctx.authz.require(user, PERMISSIONS.FILES_STREAM);
    const { comicId, representationId, pageIndex } = z.object({
      comicId: z.string().regex(/^[a-z0-9]{6}$/),
      representationId: z.string().uuid(),
      pageIndex: z.coerce.number().int().min(0).max(100_000),
    }).parse(request.params);
    const page = await ctx.comics.getPage(user.id, comicId, representationId, pageIndex);
    reply.header("Content-Type", page.contentType);
    reply.header("Content-Length", page.body.byteLength);
    reply.header("Cache-Control", "private, max-age=300, must-revalidate");
    reply.header("X-Content-Type-Options", "nosniff");
    return reply.send(page.body);
  });

  app.get("/api/v1/comics/series", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.COMICS_READ);
    const query = comicSeriesListQuerySchema.parse(request.query);
    const result = await ctx.comics.listSeriesForUser(user.id, query);
    return {
      data: result.items,
      page: {
        page: result.page,
        limit: result.limit,
        total: result.total,
        totalPages: result.totalPages,
      },
    };
  });

  app.get("/api/v1/comics/story-arcs", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.COMICS_READ);
    const query = comicStoryArcListQuerySchema.parse(request.query);
    const result = await ctx.comics.listStoryArcsForUser(user.id, query);
    return { data: result.items, page: result.page };
  });

  app.get("/api/v1/comics/story-arcs/:ref", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.COMICS_READ);
    const { ref } = z.object({ ref: z.string().min(1).max(250) }).parse(request.params);
    const query = z.object({
      page: z.coerce.number().int().min(1).default(1),
      limit: z.coerce.number().int().min(1).max(100).default(42),
    }).parse(request.query);
    return { data: await ctx.comics.getStoryArcForUser(user.id, ref, query) };
  });

  app.post("/api/v1/comics/series/:seriesId/follow", async (request, reply) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.COMICS_WRITE);
    const { seriesId } = z
      .object({ seriesId: z.string().uuid() })
      .parse(request.params);
    await ctx.comics.followSeries(user.id, seriesId);
    return reply.status(204).send();
  });

  app.get("/api/v1/comics/series/:ref", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.COMICS_READ);
    const { ref } = z.object({ ref: z.string().min(1).max(250) }).parse(request.params);
    const query = z
      .object({
        page: z.coerce.number().int().min(1).default(1),
        limit: z.coerce.number().int().min(1).max(100).default(42),
      })
      .parse(request.query);
    return { data: await ctx.comics.getSeriesForUser(user.id, ref, query) };
  });

  app.get("/api/v1/comics/series/:ref/missing-issues", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.COMICS_READ);
    const { ref } = z.object({ ref: z.string().min(1).max(250) }).parse(request.params);
    return { data: await ctx.comics.listMissingIssuesForUser(user.id, ref) };
  });

  app.post("/api/v1/comics/series/:ref/missing-issues", async (request, reply) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.COMICS_WRITE);
    const { ref } = z.object({ ref: z.string().min(1).max(250) }).parse(request.params);
    const body = comicMissingIssueCreateSchema.parse(request.body);
    const data = await ctx.comics.addMissingIssueForUser(user.id, ref, body);
    return reply.status(201).send({ data });
  });

  app.delete("/api/v1/comics/series/:ref/missing-issues/:missingIssueId", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.COMICS_WRITE);
    const { ref, missingIssueId } = z.object({ ref: z.string().min(1).max(250), missingIssueId: z.string().uuid() }).parse(request.params);
    await ctx.comics.removeMissingIssueForUser(user.id, ref, missingIssueId);
    return { data: { ok: true } };
  });

  app.delete("/api/v1/comics/series/:seriesId/follow", async (request, reply) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.COMICS_WRITE);
    const { seriesId } = z
      .object({ seriesId: z.string().uuid() })
      .parse(request.params);
    await ctx.comics.unfollowSeries(user.id, seriesId);
    return reply.status(204).send();
  });

  app.get("/api/v1/comics", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.COMICS_READ);
    const query = comicListQuerySchema.parse(request.query);
    const result = await ctx.comics.listForUser(user.id, query);
    return {
      data: result.items,
      page: {
        page: result.page,
        limit: result.limit,
        total: result.total,
        totalPages: result.totalPages,
      },
    };
  });

  app.get("/api/v1/comics/:ref", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.COMICS_READ);
    const { ref } = z.object({ ref: z.string().min(1).max(250) }).parse(request.params);
    return { data: await ctx.comics.getForUser(user.id, ref) };
  });

  app.get("/api/v1/comics/:ref/physical-copies", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.COMICS_READ);
    const { ref } = z.object({ ref: z.string().min(1).max(250) }).parse(request.params);
    const comic = await ctx.comics.getForUser(user.id, ref);
    const holding = await ctx.physicalHoldings.getComicHoldingForUser(user.id, comic.id);
    return { data: holding ? await ctx.physicalHoldings.listCopiesForHolding(holding.id) : [] };
  });

  app.post("/api/v1/comics/:ref/physical-copies", async (request, reply) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.COMICS_READ);
    ctx.authz.require(user, PERMISSIONS.COMICS_READ);
    ctx.authz.require(user, PERMISSIONS.MEDIA_PHYSICAL_MANAGE);
    const { ref } = z.object({ ref: z.string().min(1).max(250) }).parse(request.params);
    const comic = await ctx.comics.getForUser(user.id, ref);
    const body = z.object({
      format: z.string().trim().min(1).max(80).optional(),
      edition: z.string().max(500).optional(),
      location: z.string().max(500).optional(),
      condition: z.string().max(200).optional(),
      isSigned: z.boolean().optional(),
      signer: z.string().max(300).optional(),
      copyNumber: z.number().int().positive().optional(),
      notes: z.string().max(10_000).optional(),
    }).parse(request.body ?? {});
    const existing = await ctx.physicalHoldings.getComicHoldingForUser(user.id, comic.id);
    let copy;
    if (existing) {
      copy = await ctx.physicalHoldings.createCopy(existing.id, body);
    } else {
      const { holding } = await ctx.physicalHoldings.markComicOwned(user.id, comic.id, body);
      [copy] = await ctx.physicalHoldings.listCopiesForHolding(holding.id);
    }
    return reply.status(201).send({ data: copy });
  });

  app.delete("/api/v1/comics/:ref/physical-copies/:copyId", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.COMICS_READ);
    ctx.authz.require(user, PERMISSIONS.MEDIA_PHYSICAL_MANAGE);
    const { ref, copyId } = z.object({ ref: z.string().min(1).max(250), copyId: z.string().uuid() }).parse(request.params);
    const comic = await ctx.comics.getForUser(user.id, ref);
    const holding = await ctx.physicalHoldings.getComicHoldingForUser(user.id, comic.id);
    const copy = await ctx.physicalHoldings.getCopy(copyId);
    if (!holding || !copy || copy.holdingId !== holding.id) throw new NotFoundError("Physical copy not found");
    await ctx.physicalHoldings.deleteCopy(copyId);
    return { data: { ok: true } };
  });

  app.post("/api/v1/comics/:ref/physical-copies/:copyId/lend", async (request, reply) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.COMICS_READ);
    ctx.authz.require(user, PERMISSIONS.MEDIA_PHYSICAL_MANAGE);
    const { ref, copyId } = z.object({ ref: z.string().min(1).max(250), copyId: z.string().uuid() }).parse(request.params);
    const comic = await ctx.comics.getForUser(user.id, ref);
    const holding = await ctx.physicalHoldings.getComicHoldingForUser(user.id, comic.id);
    const copy = await ctx.physicalHoldings.getCopy(copyId);
    if (!holding || !copy || copy.holdingId !== holding.id) throw new NotFoundError("Physical copy not found");
    const body = z.object({ borrowerName: z.string().trim().min(1).max(200), lentAt: z.string().datetime().optional(), expectedReturnAt: z.string().datetime().optional().nullable(), notes: z.string().max(2000).optional().nullable() }).parse(request.body ?? {});
    const loan = await ctx.physicalHoldings.lendCopy(copyId, body);
    return reply.status(201).send({ data: loan });
  });

  app.post("/api/v1/comics/:ref/physical-copies/:copyId/return", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.COMICS_READ);
    ctx.authz.require(user, PERMISSIONS.MEDIA_PHYSICAL_MANAGE);
    const { ref, copyId } = z.object({ ref: z.string().min(1).max(250), copyId: z.string().uuid() }).parse(request.params);
    const comic = await ctx.comics.getForUser(user.id, ref);
    const holding = await ctx.physicalHoldings.getComicHoldingForUser(user.id, comic.id);
    const copy = await ctx.physicalHoldings.getCopy(copyId);
    if (!holding || !copy || copy.holdingId !== holding.id) throw new NotFoundError("Physical copy not found");
    const loan = await ctx.physicalHoldings.returnCopy(copyId);
    if (!loan) throw new ValidationError("No active loan for this copy");
    return { data: loan };
  });

  app.get("/api/v1/comics/:ref/collection-entries", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.COMICS_READ);
    const { ref } = z.object({ ref: z.string().min(1).max(250) }).parse(request.params);
    return { data: await ctx.comics.listCollectionEntriesForUser(user.id, ref) };
  });

  app.post("/api/v1/comics/:ref/collection-entries", async (request, reply) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.COMICS_WRITE);
    const { ref } = z.object({ ref: z.string().min(1).max(250) }).parse(request.params);
    const body = comicCollectionEntryCreateSchema.parse(request.body);
    const data = await ctx.comics.addCollectionEntryForUser(user.id, ref, body);
    return reply.status(201).send({ data });
  });

  app.delete("/api/v1/comics/:ref/collection-entries/:entryId", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.COMICS_WRITE);
    const { ref, entryId } = z.object({ ref: z.string().min(1).max(250), entryId: z.string().uuid() }).parse(request.params);
    await ctx.comics.removeCollectionEntryForUser(user.id, ref, entryId);
    return { data: { ok: true } };
  });
}

function parseByteRange(value: string | undefined, size: number): { start: number; end: number } | "invalid" | undefined {
  if (!value) return undefined;
  const match = /^bytes=(\d+)-(\d*)$/.exec(value);
  if (!match) return "invalid";
  const start = Number(match[1]);
  const end = match[2] ? Number(match[2]) : size - 1;
  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 || start >= size || end < start || end >= size) return "invalid";
  return { start, end };
}
