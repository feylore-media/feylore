import {
  comicArchiveParams,
  archiveStatus,
  previewArchive,
  queueArchive,
} from "../modules/comics/archive-operations.js";
import type { FastifyInstance } from "fastify";
import { comicPullList } from "../modules/comics/pull-list.js";
import { z } from "zod";
import {
  comicListQuerySchema,
  comicSeriesListQuerySchema,
  comicStoryArcListQuerySchema,
  comicCreateSchema,
  comicMissingIssueCreateSchema,
  comicCollectionEntryCreateSchema,
  comicPageCorrectionSchema,
} from "../../shared/comics.js";
import { PERMISSIONS } from "../../shared/permissions.js";
import { NotFoundError, ValidationError } from "../../shared/errors.js";
import {
  editionPatchSchema,
  annotationCreateSchema,
  annotationUpdateSchema,
  bookmarkCreateSchema,
} from "../../shared/books.js";
import type { AppContext } from "../context.js";
import { requireAuth, requireExpectedAccountMatch } from "./auth-hooks.js";
import { serializeComicInfoXml } from "../modules/comics/comicinfo-xml.js";
import { workReaderPreferencesUpdateSchema } from "../../shared/fonts.js";

import { SeriesSubscriptions } from "../modules/subscriptions/series.js";
import {
  registerPublicationSchema,
  publicationFollowSchema,
} from "../../shared/publication-subscriptions.js";
import type { FastifyRequest } from "fastify";

import { discoverFeed, parseReleases } from "../modules/subscriptions/feed.js";
import {
  Discovery,
  actionSchema,
  overrides,
} from "../modules/comics/discovery.js";
import { comicCapabilities } from "../../shared/comic-discovery.js";
import { eq } from "drizzle-orm";
import { comics } from "../db/schema.js";
import { registerEntityRelationshipRoutes } from "./relationship-routes.js";
export function registerComicsRoutes(app: FastifyInstance, ctx: AppContext) {
  const feeds = new SeriesSubscriptions(ctx.db, ctx.comics);
  const root = "/api/v1/comics/series/:seriesId/feeds";
  const seriesParams = z.object({ seriesId: z.string().uuid() });
  const sourceParams = seriesParams.extend({ feedId: z.string().uuid() });
  function account(request: FastifyRequest, write = false, add = false) {
    const user = requireAuth(request);
    requireExpectedAccountMatch(request, user.id);
    ctx.authz.require(user, PERMISSIONS.COMICS_READ);
    if (write) ctx.authz.require(user, PERMISSIONS.COMICS_WRITE);
    if (add) ctx.authz.require(user, PERMISSIONS.INGEST_WRITE);
    return user.id;
  }
  const archivePath =
    "/api/v1/comics/:comicId/representations/:representationId/archive";
  app.get(archivePath, async (request) => {
    const user = account(request);
    const { comicId, representationId } = comicArchiveParams.parse(
      request.params,
    );
    return { data: await previewArchive(ctx, user, comicId, representationId) };
  });
  app.get(archivePath + "/comicinfo.xml", async (request, reply) => {
    const user = account(request);
    const { comicId, representationId } = comicArchiveParams.parse(
      request.params,
    );
    const { xml } = await previewArchive(ctx, user, comicId, representationId);
    return reply
      .type("application/xml")
      .header("Content-Disposition", 'attachment; filename="ComicInfo.xml"')
      .send(xml);
  });
  app.get(archivePath + "/status", async (request) => {
    const user = account(request);
    const { comicId, representationId } = comicArchiveParams.parse(
      request.params,
    );
    return { data: await archiveStatus(ctx, user, comicId, representationId) };
  });
  app.post(archivePath, async (request, reply) => {
    const user = account(request, true, true);
    const params = comicArchiveParams.parse(request.params);
    const jobId = await queueArchive(ctx, user, {
      ...z.record(z.string(), z.unknown()).parse(request.body),
      ...params,
    });
    return reply.code(202).send({ data: { jobId } });
  });
  const discovery = new Discovery(ctx);
  app.post(
    "/api/v1/comics/discovery/preview",
    { config: { rateLimit: { max: 8, timeWindow: "1 minute" } } },
    async (request) => {
      account(request);
      const { url } = z
        .object({ url: z.string().url().max(2048) })
        .parse(request.body);
      try {
        const response = await discoverFeed(url);
        if (response.status !== 200) throw new Error();
        const feed = await parseReleases(
          response.body,
          response.finalUrl ?? response.feedUrl,
        );
        return { data: feed.releases.slice(0, 30) };
      } catch {
        throw new ValidationError(
          "Could not preview a public RSS or Atom feed",
        );
      }
    },
  );
  app.get("/api/v1/comics/discovery", async (request) => ({
    data: await discovery.wishlist(account(request)),
    capabilities: comicCapabilities,
  }));
  app.post(
    "/api/v1/comics/discovery",
    { config: { rateLimit: { max: 40, timeWindow: "1 minute" } } },
    async (request) => {
      const input = actionSchema.parse(request.body);
      const add = input.action === "acquire" || input.action === "subscribe";
      const user = account(request, add || input.action === "identify", add);
      return { data: await discovery.run(user, input) };
    },
  );
  app.get("/api/v1/comics/:ref/evidence", async (request) => {
    const comic = await ctx.comics.getForUser(
      account(request),
      z.object({ ref: z.string() }).parse(request.params).ref,
    );
    const row = await ctx.db.query.comics.findFirst({
      where: eq(comics.id, comic.id),
      columns: { providerEvidence: true },
    });
    return { data: row?.providerEvidence ?? null };
  });
  app.patch("/api/v1/comics/:ref/evidence", async (request, reply) => {
    await discovery.manual(
      account(request, true),
      z.object({ ref: z.string() }).parse(request.params).ref,
      overrides.parse(request.body),
    );
    return reply.code(204).send();
  });
  app.get(root, async (request) => ({
    data: await feeds.list(
      account(request),
      seriesParams.parse(request.params).seriesId,
    ),
  }));
  app.post(
    root,
    { config: { rateLimit: { max: 12, timeWindow: "1 minute" } } },
    async (request) => ({
      data: await feeds.register(
        account(request, true, true),
        seriesParams.parse(request.params).seriesId,
        registerPublicationSchema.parse(request.body),
      ),
    }),
  );
  app.put(root + "/:feedId/follow", async (request, reply) => {
    const { seriesId, feedId } = sourceParams.parse(request.params);
    await feeds.follow(
      account(request, true),
      seriesId,
      feedId,
      publicationFollowSchema.parse(request.body),
    );
    return reply.code(204).send();
  });
  app.get(root + "/:feedId/releases", async (request) => {
    const { seriesId, feedId } = sourceParams.parse(request.params);
    const { page } = z
      .object({ page: z.coerce.number().int().min(1).max(10000).default(1) })
      .parse(request.query);
    return {
      data: await feeds.history(account(request), seriesId, feedId, page),
    };
  });
  app.post(root + "/:feedId/releases/:id", async (request) => {
    const { seriesId, feedId, id } = sourceParams
      .extend({ id: z.string().uuid() })
      .parse(request.params);
    return {
      data: await feeds.add(account(request, true, true), seriesId, feedId, id),
    };
  });
  app.get("/api/v1/comics/:ref/reader-preferences", async (request) => {
    const user = requireAuth(request);
    requireExpectedAccountMatch(request, user.id);
    ctx.authz.require(user, PERMISSIONS.COMICS_READ);
    const { ref } = z
      .object({ ref: z.string().min(1).max(250) })
      .parse(request.params);
    const comic = await ctx.comics.getForUser(user.id, ref);
    return {
      data: await ctx.readerTypography.getWorkPreferences(
        user.id,
        "comic",
        comic.id,
      ),
    };
  });
  app.put("/api/v1/comics/:ref/reader-preferences", async (request) => {
    const user = requireAuth(request);
    requireExpectedAccountMatch(request, user.id);
    ctx.authz.require(user, PERMISSIONS.COMICS_READ);
    const { ref } = z
      .object({ ref: z.string().min(1).max(250) })
      .parse(request.params);
    const comic = await ctx.comics.getForUser(user.id, ref);
    return {
      data: await ctx.readerTypography.putWorkPreferences(
        user.id,
        "comic",
        comic.id,
        workReaderPreferencesUpdateSchema.parse(request.body),
      ),
    };
  });
  app.delete(
    "/api/v1/comics/:ref/reader-preferences",
    async (request, reply) => {
      const user = requireAuth(request);
      requireExpectedAccountMatch(request, user.id);
      ctx.authz.require(user, PERMISSIONS.COMICS_READ);
      const { ref } = z
        .object({ ref: z.string().min(1).max(250) })
        .parse(request.params);
      const comic = await ctx.comics.getForUser(user.id, ref);
      await ctx.readerTypography.deleteWorkPreferences(
        user.id,
        "comic",
        comic.id,
      );
      return reply.status(204).send();
    },
  );
  app.get(
    "/api/v1/comics/:ref/representations/:representationId/reader-preferences",
    async (request) => {
      const user = requireAuth(request);
      requireExpectedAccountMatch(request, user.id);
      ctx.authz.require(user, PERMISSIONS.COMICS_READ);
      const { ref, representationId } = z
        .object({
          ref: z.string().min(1).max(250),
          representationId: z.string().uuid(),
        })
        .parse(request.params);
      const comic = await ctx.comics.getForUser(user.id, ref);
      if (
        !comic.representations.some(
          (rep) => rep.id === representationId && rep.status === "active",
        )
      )
        throw new NotFoundError("Comic representation not found");
      return {
        data: await ctx.readerTypography.getWorkPreferences(
          user.id,
          "comic_representation",
          representationId,
        ),
      };
    },
  );
  app.put(
    "/api/v1/comics/:ref/representations/:representationId/reader-preferences",
    async (request) => {
      const user = requireAuth(request);
      requireExpectedAccountMatch(request, user.id);
      ctx.authz.require(user, PERMISSIONS.COMICS_READ);
      const { ref, representationId } = z
        .object({
          ref: z.string().min(1).max(250),
          representationId: z.string().uuid(),
        })
        .parse(request.params);
      const comic = await ctx.comics.getForUser(user.id, ref);
      if (
        !comic.representations.some(
          (rep) => rep.id === representationId && rep.status === "active",
        )
      )
        throw new NotFoundError("Comic representation not found");
      return {
        data: await ctx.readerTypography.putWorkPreferences(
          user.id,
          "comic_representation",
          representationId,
          workReaderPreferencesUpdateSchema.parse(request.body),
        ),
      };
    },
  );
  app.delete(
    "/api/v1/comics/:ref/representations/:representationId/reader-preferences",
    async (request, reply) => {
      const user = requireAuth(request);
      requireExpectedAccountMatch(request, user.id);
      ctx.authz.require(user, PERMISSIONS.COMICS_READ);
      const { ref, representationId } = z
        .object({
          ref: z.string().min(1).max(250),
          representationId: z.string().uuid(),
        })
        .parse(request.params);
      const comic = await ctx.comics.getForUser(user.id, ref);
      if (
        !comic.representations.some(
          (rep) => rep.id === representationId && rep.status === "active",
        )
      )
        throw new NotFoundError("Comic representation not found");
      await ctx.readerTypography.deleteWorkPreferences(
        user.id,
        "comic_representation",
        representationId,
      );
      return reply.status(204).send();
    },
  );
  app.get("/api/v1/comic-series/:ref/reader-preferences", async (request) => {
    const user = requireAuth(request);
    requireExpectedAccountMatch(request, user.id);
    ctx.authz.require(user, PERMISSIONS.COMICS_READ);
    const { ref } = z
      .object({ ref: z.string().min(1).max(250) })
      .parse(request.params);
    const series = await ctx.comics.getSeriesForUser(user.id, ref);
    return {
      data: await ctx.readerTypography.getWorkPreferences(
        user.id,
        "comic_series",
        series.series.id,
      ),
    };
  });
  app.put("/api/v1/comic-series/:ref/reader-preferences", async (request) => {
    const user = requireAuth(request);
    requireExpectedAccountMatch(request, user.id);
    ctx.authz.require(user, PERMISSIONS.COMICS_READ);
    const { ref } = z
      .object({ ref: z.string().min(1).max(250) })
      .parse(request.params);
    const series = await ctx.comics.getSeriesForUser(user.id, ref);
    return {
      data: await ctx.readerTypography.putWorkPreferences(
        user.id,
        "comic_series",
        series.series.id,
        workReaderPreferencesUpdateSchema.parse(request.body),
      ),
    };
  });
  app.delete(
    "/api/v1/comic-series/:ref/reader-preferences",
    async (request, reply) => {
      const user = requireAuth(request);
      requireExpectedAccountMatch(request, user.id);
      ctx.authz.require(user, PERMISSIONS.COMICS_READ);
      const { ref } = z
        .object({ ref: z.string().min(1).max(250) })
        .parse(request.params);
      const series = await ctx.comics.getSeriesForUser(user.id, ref);
      await ctx.readerTypography.deleteWorkPreferences(
        user.id,
        "comic_series",
        series.series.id,
      );
      return reply.status(204).send();
    },
  );
  app.get("/api/v1/comics/:ref/comicinfo.xml", async (request, reply) => {
    const user = requireAuth(request);
    requireExpectedAccountMatch(request, user.id);
    ctx.authz.require(user, PERMISSIONS.COMICS_READ);
    const { ref } = z
      .object({ ref: z.string().min(1).max(250) })
      .parse(request.params);
    const metadata = await ctx.comics.getComicInfoForUser(user.id, ref);
    reply.type("application/xml; charset=utf-8");
    return serializeComicInfoXml(metadata);
  });
  app.get("/api/v1/comics/:ref/favorite", async (request) => {
    const user = requireAuth(request);
    requireExpectedAccountMatch(request, user.id);
    ctx.authz.require(user, PERMISSIONS.COMICS_READ);
    const { ref } = z
      .object({ ref: z.string().min(1).max(250) })
      .parse(request.params);
    const comic = await ctx.comics.getForUser(user.id, ref);
    return {
      data: {
        favorite: await ctx.userState.getFavorite(user.id, "comic", comic.id),
      },
    };
  });
  app.put("/api/v1/comics/:ref/favorite", async (request) => {
    const user = requireAuth(request);
    requireExpectedAccountMatch(request, user.id);
    ctx.authz.require(user, PERMISSIONS.COMICS_WRITE);
    const { ref } = z
      .object({ ref: z.string().min(1).max(250) })
      .parse(request.params);
    const comic = await ctx.comics.getForUser(user.id, ref);
    const body = z.object({ favorite: z.boolean() }).parse(request.body);
    await ctx.userState.setFavorite(user.id, "comic", comic.id, body.favorite);
    return { data: { favorite: body.favorite } };
  });

  app.post(
    "/api/v1/comics/:comicId/representations/:representationId/download",
    async (request, reply) => {
      const user = requireAuth(request);
      requireExpectedAccountMatch(request, user.id);
      ctx.authz.require(user, PERMISSIONS.COMICS_READ);
      ctx.authz.require(user, PERMISSIONS.DOWNLOADS_MANAGE);
      const { comicId, representationId } = z
        .object({
          comicId: z.string().regex(/^[a-z0-9]{6}$/),
          representationId: z.string().uuid(),
        })
        .parse(request.params);
      const files = await ctx.comics.listDownloadFilesForUser(
        user.id,
        comicId,
        representationId,
      );
      const downloadIds: string[] = [];
      for (const fileId of files) {
        const downloadId = await ctx.downloads.create(user.id, fileId);
        await ctx.jobs.enqueue("download.prepare", {
          downloadId,
          fileId,
          userId: user.id,
          representationId,
        });
        downloadIds.push(downloadId);
      }
      reply.status(202);
      return { data: { downloadIds } };
    },
  );

  app.put(
    "/api/v1/comics/:comicId/representations/:representationId/page-corrections",
    async (request) => {
      const user = requireAuth(request);
      requireExpectedAccountMatch(request, user.id);
      ctx.authz.require(user, PERMISSIONS.COMICS_READ);
      ctx.authz.require(user, PERMISSIONS.INGEST_WRITE);
      ctx.authz.require(user, PERMISSIONS.COMICS_WRITE);
      const { comicId, representationId } = z
        .object({
          comicId: z.string().regex(/^[a-z0-9]{6}$/),
          representationId: z.string().uuid(),
        })
        .parse(request.params);
      return {
        data: await ctx.comics.updatePageCorrectionsForUser(
          user.id,
          comicId,
          representationId,
          comicPageCorrectionSchema.parse(request.body),
        ),
      };
    },
  );

  app.post("/api/v1/comics", async (request, reply) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.COMICS_WRITE);
    ctx.authz.require(user, PERMISSIONS.INGEST_WRITE);
    const body = comicCreateSchema.parse(request.body);
    if (
      body.externalSources.some((source) =>
        ["publication_feed", "mangadex_chapter"].includes(source.provider),
      )
    )
      throw new ValidationError("Use the publication release endpoint");
    const result = await ctx.comics.createForUser(user.id, body);
    reply.status(result.deduplicated ? 200 : 201);
    return { data: result };
  });

  app.get("/api/v1/comics/:ref/bookmarks", async (request) => {
    const user = requireAuth(request);
    requireExpectedAccountMatch(request, user.id);
    ctx.authz.require(user, PERMISSIONS.COMICS_READ);
    const { ref } = z
      .object({ ref: z.string().min(1).max(250) })
      .parse(request.params);
    const comic = await ctx.comics.getForUser(user.id, ref);
    return {
      data: await ctx.userState.listBookmarks(user.id, "comic", comic.id),
    };
  });
  app.post("/api/v1/comics/:ref/bookmarks", async (request, reply) => {
    const user = requireAuth(request);
    requireExpectedAccountMatch(request, user.id);
    ctx.authz.require(user, PERMISSIONS.COMICS_WRITE);
    const { ref } = z
      .object({ ref: z.string().min(1).max(250) })
      .parse(request.params);
    const comic = await ctx.comics.getForUser(user.id, ref);
    const body = bookmarkCreateSchema.parse(request.body);
    const bookmark = await ctx.userState.createBookmark(
      user.id,
      "comic",
      comic.id,
      body,
    );
    reply.status(201);
    return { data: bookmark };
  });
  app.delete("/api/v1/comics/:ref/bookmarks/:bookmarkId", async (request) => {
    const user = requireAuth(request);
    requireExpectedAccountMatch(request, user.id);
    ctx.authz.require(user, PERMISSIONS.COMICS_WRITE);
    const { ref, bookmarkId } = z
      .object({
        ref: z.string().min(1).max(250),
        bookmarkId: z.string().uuid(),
      })
      .parse(request.params);
    await ctx.comics.getForUser(user.id, ref);
    await ctx.userState.deleteBookmark(user.id, bookmarkId);
    return { data: { ok: true } };
  });

  app.get("/api/v1/comics/:ref/annotations", async (request) => {
    const user = requireAuth(request);
    requireExpectedAccountMatch(request, user.id);
    ctx.authz.require(user, PERMISSIONS.COMICS_READ);
    const { ref } = z
      .object({ ref: z.string().min(1).max(250) })
      .parse(request.params);
    const comic = await ctx.comics.getForUser(user.id, ref);
    return {
      data: await ctx.userState.listAnnotations(user.id, "comic", comic.id),
    };
  });
  app.post("/api/v1/comics/:ref/annotations", async (request, reply) => {
    const user = requireAuth(request);
    requireExpectedAccountMatch(request, user.id);
    ctx.authz.require(user, PERMISSIONS.COMICS_WRITE);
    const { ref } = z
      .object({ ref: z.string().min(1).max(250) })
      .parse(request.params);
    const comic = await ctx.comics.getForUser(user.id, ref);
    const body = annotationCreateSchema.parse(request.body);
    const annotation = await ctx.userState.createAnnotation(
      user.id,
      "comic",
      comic.id,
      body,
    );
    reply.status(201);
    return { data: annotation };
  });
  app.patch(
    "/api/v1/comics/:ref/annotations/:annotationId",
    async (request) => {
      const user = requireAuth(request);
      requireExpectedAccountMatch(request, user.id);
      ctx.authz.require(user, PERMISSIONS.COMICS_WRITE);
      const { ref, annotationId } = z
        .object({
          ref: z.string().min(1).max(250),
          annotationId: z.string().uuid(),
        })
        .parse(request.params);
      await ctx.comics.getForUser(user.id, ref);
      const body = annotationUpdateSchema.parse(request.body);
      return {
        data: await ctx.userState.updateAnnotation(user.id, annotationId, body),
      };
    },
  );
  app.delete(
    "/api/v1/comics/:ref/annotations/:annotationId",
    async (request) => {
      const user = requireAuth(request);
      requireExpectedAccountMatch(request, user.id);
      ctx.authz.require(user, PERMISSIONS.COMICS_WRITE);
      const { ref, annotationId } = z
        .object({
          ref: z.string().min(1).max(250),
          annotationId: z.string().uuid(),
        })
        .parse(request.params);
      await ctx.comics.getForUser(user.id, ref);
      await ctx.userState.deleteAnnotation(user.id, annotationId);
      return { data: { ok: true } };
    },
  );

  app.head(
    "/api/v1/comics/:comicId/representations/:representationId/content",
    async (request, reply) => {
      const user = requireAuth(request);
      ctx.authz.require(user, PERMISSIONS.COMICS_READ);
      ctx.authz.require(user, PERMISSIONS.FILES_STREAM);
      const { comicId, representationId } = z
        .object({
          comicId: z.string().regex(/^[a-z0-9]{6}$/),
          representationId: z.string().uuid(),
        })
        .parse(request.params);
      const file = await ctx.comics.getPdfFile(
        user.id,
        comicId,
        representationId,
      );
      reply.header("Content-Type", "application/pdf");
      reply.header("Content-Length", file.size);
      reply.header("Accept-Ranges", "bytes");
      reply.header("ETag", `"${file.checksum ?? file.id}"`);
      reply.header("Cache-Control", "private, no-store");
      return reply.send();
    },
  );

  app.get(
    "/api/v1/comics/:comicId/representations/:representationId/content",
    async (request, reply) => {
      const user = requireAuth(request);
      ctx.authz.require(user, PERMISSIONS.COMICS_READ);
      ctx.authz.require(user, PERMISSIONS.FILES_STREAM);
      const { comicId, representationId } = z
        .object({
          comicId: z.string().regex(/^[a-z0-9]{6}$/),
          representationId: z.string().uuid(),
        })
        .parse(request.params);
      const file = await ctx.comics.getPdfFile(
        user.id,
        comicId,
        representationId,
      );
      const range = parseByteRange(request.headers.range, file.size);
      reply.header("Content-Type", "application/pdf");
      reply.header("Accept-Ranges", "bytes");
      reply.header("ETag", `"${file.checksum ?? file.id}"`);
      reply.header("Cache-Control", "private, no-store");
      reply.header("X-Content-Type-Options", "nosniff");
      if (range === "invalid") {
        reply.header("Content-Range", `bytes */${file.size}`);
        return reply.status(416).send({
          error: { code: "RANGE_NOT_SATISFIABLE", message: "Invalid range" },
        });
      }
      if (range) {
        const { stream } = await ctx.files.getStream(file.id, range);
        reply.status(206);
        reply.header(
          "Content-Range",
          `bytes ${range.start}-${range.end}/${file.size}`,
        );
        reply.header("Content-Length", range.end - range.start + 1);
        return reply.send(stream);
      }
      const { stream } = await ctx.files.getStream(file.id);
      reply.header("Content-Length", file.size);
      return reply.send(stream);
    },
  );

  app.get(
    "/api/v1/comics/:comicId/representations/:representationId/pages",
    async (request) => {
      const user = requireAuth(request);
      ctx.authz.require(user, PERMISSIONS.COMICS_READ);
      ctx.authz.require(user, PERMISSIONS.FILES_STREAM);
      const { comicId, representationId } = z
        .object({
          comicId: z.string().regex(/^[a-z0-9]{6}$/),
          representationId: z.string().uuid(),
        })
        .parse(request.params);
      return {
        data: await ctx.comics.getPageManifest(
          user.id,
          comicId,
          representationId,
        ),
      };
    },
  );

  app.get(
    "/api/v1/comics/:comicId/representations/:representationId/pages/:pageIndex",
    async (request, reply) => {
      const user = requireAuth(request);
      ctx.authz.require(user, PERMISSIONS.COMICS_READ);
      ctx.authz.require(user, PERMISSIONS.FILES_STREAM);
      const { comicId, representationId, pageIndex } = z
        .object({
          comicId: z.string().regex(/^[a-z0-9]{6}$/),
          representationId: z.string().uuid(),
          pageIndex: z.coerce.number().int().min(0).max(199_999),
        })
        .parse(request.params);
      const page = await ctx.comics.getPage(
        user.id,
        comicId,
        representationId,
        pageIndex,
      );
      reply.header("Content-Type", page.contentType);
      reply.header("Content-Length", page.body.byteLength);
      reply.header("Cache-Control", "private, no-store");
      reply.header("X-Content-Type-Options", "nosniff");
      return reply.send(page.body);
    },
  );

  app.get(
    "/api/v1/comics/:comicId/representations/:representationId/cover",
    async (request, reply) => {
      const user = requireAuth(request);
      ctx.authz.require(user, PERMISSIONS.COMICS_READ);
      ctx.authz.require(user, PERMISSIONS.FILES_STREAM);
      const { comicId, representationId } = z
        .object({
          comicId: z.string().regex(/^[a-z0-9]{6}$/),
          representationId: z.string().uuid(),
        })
        .parse(request.params);
      const cover = await ctx.comics.getCoverPage(
        user.id,
        comicId,
        representationId,
      );
      reply.type(cover.contentType);
      reply.header("Cache-Control", "private, no-store");
      return reply.send(cover.body);
    },
  );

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

  app.get("/api/v1/comics/pull-list", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.COMICS_READ);
    const { page } = z
      .object({ page: z.coerce.number().int().min(1).max(10000).default(1) })
      .parse(request.query);
    return comicPullList(ctx.db, user.id, page);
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
    const { ref } = z
      .object({ ref: z.string().min(1).max(250) })
      .parse(request.params);
    const query = z
      .object({
        page: z.coerce.number().int().min(1).default(1),
        limit: z.coerce.number().int().min(1).max(100).default(42),
      })
      .parse(request.query);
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
    const { ref } = z
      .object({ ref: z.string().min(1).max(250) })
      .parse(request.params);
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
    const { ref } = z
      .object({ ref: z.string().min(1).max(250) })
      .parse(request.params);
    return { data: await ctx.comics.listMissingIssuesForUser(user.id, ref) };
  });

  app.get("/api/v1/comics/series/:ref/inferred-gaps", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.COMICS_READ);
    const { ref } = z
      .object({ ref: z.string().min(1).max(250) })
      .parse(request.params);
    return { data: await ctx.comics.listInferredGapsForUser(user.id, ref) };
  });

  app.post(
    "/api/v1/comics/series/:ref/missing-issues",
    async (request, reply) => {
      const user = requireAuth(request);
      ctx.authz.require(user, PERMISSIONS.COMICS_WRITE);
      const { ref } = z
        .object({ ref: z.string().min(1).max(250) })
        .parse(request.params);
      const body = comicMissingIssueCreateSchema.parse(request.body);
      const data = await ctx.comics.addMissingIssueForUser(user.id, ref, body);
      return reply.status(201).send({ data });
    },
  );

  app.delete(
    "/api/v1/comics/series/:ref/missing-issues/:missingIssueId",
    async (request) => {
      const user = requireAuth(request);
      ctx.authz.require(user, PERMISSIONS.COMICS_WRITE);
      const { ref, missingIssueId } = z
        .object({
          ref: z.string().min(1).max(250),
          missingIssueId: z.string().uuid(),
        })
        .parse(request.params);
      await ctx.comics.removeMissingIssueForUser(user.id, ref, missingIssueId);
      return { data: { ok: true } };
    },
  );

  app.delete(
    "/api/v1/comics/series/:seriesId/follow",
    async (request, reply) => {
      const user = requireAuth(request);
      ctx.authz.require(user, PERMISSIONS.COMICS_WRITE);
      const { seriesId } = z
        .object({ seriesId: z.string().uuid() })
        .parse(request.params);
      await ctx.comics.unfollowSeries(user.id, seriesId);
      return reply.status(204).send();
    },
  );

  app.get("/api/v1/comics", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.COMICS_READ);
    const query = comicListQuerySchema.parse(request.query);
    const result = await ctx.comics.listForUser(
      user.id,
      query,
      query.view ? { view: query.view } : undefined,
    );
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

  app.get("/api/v1/comics/:ref/next", async (request) => {
    const user = requireAuth(request);
    requireExpectedAccountMatch(request, user.id);
    ctx.authz.require(user, PERMISSIONS.COMICS_READ);
    const { ref } = z
      .object({ ref: z.string().min(1).max(250) })
      .parse(request.params);
    return { data: await ctx.comics.getNextForUser(user.id, ref) };
  });

  app.get("/api/v1/comics/:ref/orders", async (request) => {
    const user = requireAuth(request);
    requireExpectedAccountMatch(request, user.id);
    ctx.authz.require(user, PERMISSIONS.COMICS_READ);
    const { ref } = z
      .object({ ref: z.string().min(1).max(250) })
      .parse(request.params);
    const comic = await ctx.comics.getForUser(user.id, ref);
    const accessibleShelves = await ctx.shelves.listAccessible(user);
    const entries = await ctx.orders.listContextualSubjectEntries(
      "comic",
      comic.id,
      accessibleShelves.map((shelf) => shelf.id),
    );
    return {
      data: entries.map((entry) => ({
        orderId: entry.order_id,
        entryId: entry.entry_id,
        orderName: entry.order_name,
        shelfId: entry.shelf_id,
        shelfName: entry.shelf_name,
        position: entry.position,
        entryTitle: entry.entry_title,
      })),
    };
  });

  app.get("/api/v1/comics/:ref", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.COMICS_READ);
    const { ref } = z
      .object({ ref: z.string().min(1).max(250) })
      .parse(request.params);
    return { data: await ctx.comics.getForUser(user.id, ref) };
  });

  app.get("/api/v1/comics/:ref/physical-copies", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.COMICS_READ);
    const { ref } = z
      .object({ ref: z.string().min(1).max(250) })
      .parse(request.params);
    const comic = await ctx.comics.getForUser(user.id, ref);
    const holding = await ctx.physicalHoldings.getComicHoldingForUser(
      user.id,
      comic.id,
    );
    return {
      data: holding
        ? await ctx.physicalHoldings.listCopiesForHolding(holding.id)
        : [],
    };
  });

  app.post("/api/v1/comics/:ref/physical-copies", async (request, reply) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.COMICS_READ);
    ctx.authz.require(user, PERMISSIONS.MEDIA_PHYSICAL_MANAGE);
    const { ref } = z
      .object({ ref: z.string().min(1).max(250) })
      .parse(request.params);
    const comic = await ctx.comics.getForUser(user.id, ref);
    const body = z
      .object({
        manifestationId: z.string().uuid().nullable().optional(),
        format: z.string().trim().min(1).max(80).optional(),
        edition: z.string().max(500).optional(),
        location: z.string().max(500).optional(),
        condition: z.string().max(200).optional(),
        isSigned: z.boolean().optional(),
        signer: z.string().max(300).optional(),
        copyNumber: z.number().int().positive().optional(),
        printing: z.string().max(200).optional(),
        variantDescription: z.string().max(500).optional(),
        gradingAuthority: z.string().max(120).optional(),
        grade: z.string().max(80).optional(),
        slabCertNumber: z.string().max(200).optional(),
        acquiredFrom: z.string().max(500).optional(),
        acquiredAt: z.string().datetime().optional(),
        purchasePriceCents: z
          .number()
          .int()
          .min(0)
          .max(100_000_000_000)
          .optional(),
        notes: z.string().max(10_000).optional(),
      })
      .parse(request.body ?? {});
    const existing = await ctx.physicalHoldings.getComicHoldingForUser(
      user.id,
      comic.id,
    );
    let copy;
    if (existing) {
      copy = await ctx.physicalHoldings.createCopy(existing.id, body);
    } else {
      const { holding } = await ctx.physicalHoldings.markComicOwned(
        user.id,
        comic.id,
        body,
      );
      [copy] = await ctx.physicalHoldings.listCopiesForHolding(holding.id);
    }
    return reply.status(201).send({ data: copy });
  });

  app.get("/api/v1/comics/:ref/editions", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.COMICS_READ);
    const { ref } = z
      .object({ ref: z.string().min(1).max(250) })
      .parse(request.params);
    const comic = await ctx.comics.getForUser(user.id, ref);
    return {
      data: await ctx.editions.resolveEditionsForWork("comic", comic.id, {
        title: comic.title,
        subtitle: null,
        coverFileId: comic.coverFileId,
        language: null,
        contributors: [],
      }),
    };
  });
  app.post("/api/v1/comics/:ref/editions", async (request, reply) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.COMICS_READ);
    ctx.authz.require(user, PERMISSIONS.COMICS_WRITE);
    const { ref } = z
      .object({ ref: z.string().min(1).max(250) })
      .parse(request.params);
    const comic = await ctx.comics.getForUser(user.id, ref);
    const body = editionPatchSchema.parse(request.body);
    return reply
      .code(201)
      .send({
        data: {
          id: await ctx.editions.createEdition(
            "comic",
            comic.id,
            user.id,
            body,
          ),
        },
      });
  });
  app.patch("/api/v1/comics/:ref/editions/:editionId", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.COMICS_READ);
    ctx.authz.require(user, PERMISSIONS.COMICS_WRITE);
    const { ref, editionId } = z
      .object({ ref: z.string().min(1).max(250), editionId: z.string().uuid() })
      .parse(request.params);
    const comic = await ctx.comics.getForUser(user.id, ref);
    await ctx.editions.updateEdition(
      "comic",
      comic.id,
      editionId,
      user.id,
      editionPatchSchema.parse(request.body),
    );
    return { data: { ok: true } };
  });

  app.patch("/api/v1/comics/:ref/physical-copies/:copyId", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.COMICS_READ);
    ctx.authz.require(user, PERMISSIONS.MEDIA_PHYSICAL_MANAGE);
    const { ref, copyId } = z
      .object({ ref: z.string().min(1).max(250), copyId: z.string().uuid() })
      .parse(request.params);
    const comic = await ctx.comics.getForUser(user.id, ref);
    const holding = await ctx.physicalHoldings.getComicHoldingForUser(
      user.id,
      comic.id,
    );
    const copy = await ctx.physicalHoldings.getCopy(copyId);
    if (!holding || !copy || copy.holdingId !== holding.id)
      throw new NotFoundError("Physical copy not found");
    const body = z
      .object({
        manifestationId: z.string().uuid().nullable().optional(),
        format: z.string().trim().min(1).max(80).nullable().optional(),
        edition: z.string().max(500).nullable().optional(),
        location: z.string().max(500).nullable().optional(),
        condition: z.string().max(200).nullable().optional(),
        isSigned: z.boolean().optional(),
        signer: z.string().max(300).nullable().optional(),
        copyNumber: z.number().int().positive().nullable().optional(),
        printing: z.string().max(200).nullable().optional(),
        variantDescription: z.string().max(500).nullable().optional(),
        gradingAuthority: z.string().max(120).nullable().optional(),
        grade: z.string().max(80).nullable().optional(),
        slabCertNumber: z.string().max(200).nullable().optional(),
        acquiredFrom: z.string().max(500).nullable().optional(),
        acquiredAt: z.string().datetime().nullable().optional(),
        purchasePriceCents: z
          .number()
          .int()
          .min(0)
          .max(100_000_000_000)
          .nullable()
          .optional(),
        notes: z.string().max(10_000).nullable().optional(),
      })
      .parse(request.body ?? {});
    return { data: await ctx.physicalHoldings.updateCopy(copyId, body) };
  });

  app.delete("/api/v1/comics/:ref/physical-copies/:copyId", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.COMICS_READ);
    ctx.authz.require(user, PERMISSIONS.MEDIA_PHYSICAL_MANAGE);
    const { ref, copyId } = z
      .object({ ref: z.string().min(1).max(250), copyId: z.string().uuid() })
      .parse(request.params);
    const comic = await ctx.comics.getForUser(user.id, ref);
    const holding = await ctx.physicalHoldings.getComicHoldingForUser(
      user.id,
      comic.id,
    );
    const copy = await ctx.physicalHoldings.getCopy(copyId);
    if (!holding || !copy || copy.holdingId !== holding.id)
      throw new NotFoundError("Physical copy not found");
    await ctx.physicalHoldings.deleteCopy(copyId);
    return { data: { ok: true } };
  });

  app.post(
    "/api/v1/comics/:ref/physical-copies/:copyId/lend",
    async (request, reply) => {
      const user = requireAuth(request);
      ctx.authz.require(user, PERMISSIONS.COMICS_READ);
      ctx.authz.require(user, PERMISSIONS.MEDIA_PHYSICAL_MANAGE);
      const { ref, copyId } = z
        .object({ ref: z.string().min(1).max(250), copyId: z.string().uuid() })
        .parse(request.params);
      const comic = await ctx.comics.getForUser(user.id, ref);
      const holding = await ctx.physicalHoldings.getComicHoldingForUser(
        user.id,
        comic.id,
      );
      const copy = await ctx.physicalHoldings.getCopy(copyId);
      if (!holding || !copy || copy.holdingId !== holding.id)
        throw new NotFoundError("Physical copy not found");
      const body = z
        .object({
          borrowerName: z.string().trim().min(1).max(200),
          lentAt: z.string().datetime().optional(),
          expectedReturnAt: z.string().datetime().optional().nullable(),
          notes: z.string().max(2000).optional().nullable(),
        })
        .parse(request.body ?? {});
      const loan = await ctx.physicalHoldings.lendCopy(copyId, body);
      return reply.status(201).send({ data: loan });
    },
  );

  app.post(
    "/api/v1/comics/:ref/physical-copies/:copyId/return",
    async (request) => {
      const user = requireAuth(request);
      ctx.authz.require(user, PERMISSIONS.COMICS_READ);
      ctx.authz.require(user, PERMISSIONS.MEDIA_PHYSICAL_MANAGE);
      const { ref, copyId } = z
        .object({ ref: z.string().min(1).max(250), copyId: z.string().uuid() })
        .parse(request.params);
      const comic = await ctx.comics.getForUser(user.id, ref);
      const holding = await ctx.physicalHoldings.getComicHoldingForUser(
        user.id,
        comic.id,
      );
      const copy = await ctx.physicalHoldings.getCopy(copyId);
      if (!holding || !copy || copy.holdingId !== holding.id)
        throw new NotFoundError("Physical copy not found");
      const loan = await ctx.physicalHoldings.returnCopy(copyId);
      if (!loan) throw new ValidationError("No active loan for this copy");
      return { data: loan };
    },
  );

  app.get("/api/v1/comics/:ref/collection-entries", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.COMICS_READ);
    const { ref } = z
      .object({ ref: z.string().min(1).max(250) })
      .parse(request.params);
    return {
      data: await ctx.comics.listCollectionEntriesForUser(user.id, ref),
    };
  });

  app.post("/api/v1/comics/:ref/collection-entries", async (request, reply) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.COMICS_WRITE);
    const { ref } = z
      .object({ ref: z.string().min(1).max(250) })
      .parse(request.params);
    const body = comicCollectionEntryCreateSchema.parse(request.body);
    const data = await ctx.comics.addCollectionEntryForUser(user.id, ref, body);
    return reply.status(201).send({ data });
  });

  app.delete(
    "/api/v1/comics/:ref/collection-entries/:entryId",
    async (request) => {
      const user = requireAuth(request);
      ctx.authz.require(user, PERMISSIONS.COMICS_WRITE);
      const { ref, entryId } = z
        .object({ ref: z.string().min(1).max(250), entryId: z.string().uuid() })
        .parse(request.params);
      await ctx.comics.removeCollectionEntryForUser(user.id, ref, entryId);
      return { data: { ok: true } };
    },
  );

  registerEntityRelationshipRoutes(app, ctx, {
    prefix: "/api/v1/comics/:ref",
    entityType: "comic",
    readPermission: PERMISSIONS.COMICS_READ,
    writePermission: PERMISSIONS.COMICS_WRITE,
    resolveEntityId: async (userId, request) => {
      const { ref } = z
        .object({ ref: z.string().min(1).max(250) })
        .parse(request.params);
      const comic = await ctx.comics.getForUser(userId, ref);
      return comic.id;
    },
  });
}

function parseByteRange(
  value: string | undefined,
  size: number,
): { start: number; end: number } | "invalid" | undefined {
  if (!value) return undefined;
  const match = /^bytes=(\d+)-(\d*)$/.exec(value);
  if (!match) return "invalid";
  const start = Number(match[1]);
  const end = match[2] ? Number(match[2]) : size - 1;
  if (
    !Number.isSafeInteger(start) ||
    !Number.isSafeInteger(end) ||
    start < 0 ||
    start >= size ||
    end < start ||
    end >= size
  )
    return "invalid";
  return { start, end };
}
