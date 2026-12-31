import { eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import * as schema from "../db/schema.js";
import type { AppContext } from "../context.js";
import { requireAuth } from "./auth-hooks.js";
import { PERMISSIONS } from "../../shared/permissions.js";
import {
  createLocalPodcastShowSchema,
  createPodcastBookmarkSchema,
  logPodcastListenSchema,
  opmlImportSchema,
  podcastQueueReorderSchema,
  subscribePrivateOrPublicFeedSchema,
  updateEpisodeUserStateSchema,
  updateSubscriptionPreferencesSchema,
} from "../../shared/podcast-domain.js";
import { favoriteUpdateSchema } from "../../shared/music.js";
import {
  PODCAST_DISCOVERY_CATEGORIES,
  searchApplePodcasts,
  searchPodcastIndex,
} from "../modules/podcasts/discovery.js";
import { runPodcastFeedSync } from "../modules/podcasts/feed-sync.js";
import { outboundFetchBuffer } from "../modules/metadata/outbound-fetch.js";
import { getConfigEncryptionSecret } from "../security/secrets.js";
import { ValidationError } from "../../shared/errors.js";

export function registerPodcastDomainRoutes(
  app: FastifyInstance,
  ctx: AppContext,
) {
  // --- Public & Private Authenticated Feed Subscription ---

  app.post(
    "/api/v1/podcasts/subscribe-feed",
    { config: { rateLimit: { max: 12, timeWindow: "1 minute" } } },
    async (request, reply) => {
      const user = requireAuth(request);
      ctx.authz.require(user, PERMISSIONS.PODCASTS_WRITE);
      ctx.authz.require(user, PERMISSIONS.INGEST_WRITE);
      const body = subscribePrivateOrPublicFeedSchema.parse(request.body);
      const data = await ctx.podcastDomain.subscribeFeed(user.id, body);
      return reply.status(201).send({ data });
    },
  );

  // --- Feedless Local / Archived Podcast Show Creation ---

  app.post("/api/v1/podcasts/local", async (request, reply) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.PODCASTS_WRITE);
    ctx.authz.require(user, PERMISSIONS.INGEST_WRITE);
    const body = createLocalPodcastShowSchema.parse(request.body);
    const data = await ctx.podcastDomain.createLocalShow(user.id, body);
    return reply.status(201).send({ data });
  });

  // --- Episode Inbox / Triage Views ---

  app.get("/api/v1/podcasts/inbox", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.PODCASTS_READ);
    const query = z
      .object({
        status: z
          .enum(["inbox", "saved", "archived", "downloaded"])
          .default("inbox"),
        limit: z.coerce.number().int().min(1).max(200).default(60),
      })
      .parse(request.query);
    const data = await ctx.podcastDomain.listInboxEpisodes(user.id, query);
    return { data };
  });

  // --- External Directory Discovery (Apple Podcasts + Optional Podcast Index) ---

  app.get("/api/v1/podcasts/discover/categories", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.PODCASTS_READ);
    return { data: PODCAST_DISCOVERY_CATEGORIES };
  });

  app.get("/api/v1/podcasts/discover/search", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.PODCASTS_READ);
    const query = z
      .object({
        q: z.string().trim().min(1).max(200),
        limit: z.coerce.number().int().min(1).max(50).default(20),
      })
      .parse(request.query);

    const [appleResults, piResults, localResults] = await Promise.all([
      searchApplePodcasts(query.q, query.limit).catch(() => []),
      searchPodcastIndex(query.q, query.limit).catch(() => []),
      ctx.podcasts
        .listDiscoverShows(user.id, { q: query.q, limit: 15 })
        .catch(() => ({ items: [] })),
    ]);

    const subFeeds = await ctx.db
      .select({
        feedUrl: schema.podcastFeeds.feedUrl,
        showSlug: schema.podcastShows.slug,
      })
      .from(schema.podcastSubscriptions)
      .innerJoin(
        schema.podcastShows,
        eq(schema.podcastSubscriptions.showId, schema.podcastShows.id),
      )
      .innerJoin(
        schema.podcastFeeds,
        eq(schema.podcastFeeds.showId, schema.podcastShows.id),
      )
      .where(eq(schema.podcastSubscriptions.userId, user.id));

    const subscribedByUrl = new Map(
      subFeeds.map((r) => [r.feedUrl.toLowerCase(), r.showSlug]),
    );

    const seen = new Set<string>();
    const combined = [...piResults, ...appleResults]
      .filter((item) => {
        const key = (item.feedUrl ?? item.title).toLowerCase();
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      })
      .map((item) => {
        const subSlug = item.feedUrl
          ? subscribedByUrl.get(item.feedUrl.toLowerCase())
          : undefined;
        const safeArtwork =
          item.artworkUrl && item.artworkUrl.startsWith("https://")
            ? `/api/v1/podcasts/discover/artwork?url=${encodeURIComponent(item.artworkUrl)}`
            : item.artworkUrl;
        return {
          ...item,
          artworkUrl: safeArtwork,
          subscribed: Boolean(subSlug),
          localShowSlug: subSlug ?? null,
        };
      });

    for (const loc of localResults.items) {
      if (combined.some((c) => c.localShowSlug === loc.slug)) continue;
      combined.unshift({
        source: "local",
        title: loc.title,
        author: loc.author ?? null,
        feedUrl: null,
        artworkUrl: loc.coverFileId
          ? `/api/v1/files/${loc.coverFileId}/content`
          : null,
        categories: loc.categories ?? [],
        description: loc.description ?? null,
        localShowSlug: loc.slug,
        subscribed: loc.subscribed,
      });
    }

    return {
      data: combined.slice(0, query.limit),
      meta: {
        providers: {
          apple: true,
          podcastIndexConfigured: Boolean(
            process.env.PODCASTINDEX_API_KEY?.trim() &&
            process.env.PODCASTINDEX_API_SECRET?.trim(),
          ),
        },
      },
    };
  });

  // --- SSRF-safe Discovery Artwork Proxy (preserves strict img-src 'self' CSP) ---
  const ALLOWED_ARTWORK_MIME = new Set([
    "image/jpeg",
    "image/png",
    "image/webp",
    "image/avif",
    "image/gif",
  ]);

  app.get("/api/v1/podcasts/discover/artwork", async (request, reply) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.PODCASTS_READ);
    const { url } = z
      .object({
        url: z
          .string()
          .url()
          .max(2048)
          .refine((u) => u.startsWith("https://"), "HTTPS URL required"),
      })
      .parse(request.query);
    try {
      const res = await outboundFetchBuffer(url, {
        maxBytes: 1_500_000,
        timeoutMs: 8_000,
        maxRedirects: 3,
        headers: {
          accept: "image/avif,image/webp,image/png,image/jpeg,*/*;q=0.5",
        },
      });
      const mime =
        (res.mediaType ?? "").toLowerCase().split(";")[0]?.trim() ?? "";
      if (!ALLOWED_ARTWORK_MIME.has(mime)) {
        return reply.status(404).send();
      }
      return reply
        .header("content-type", mime)
        .header("cache-control", "private, max-age=86400")
        .header("x-content-type-options", "nosniff")
        .send(res.data);
    } catch {
      return reply.status(404).send();
    }
  });

  // --- OPML 2.0 Import & Export ---

  app.get("/api/v1/podcasts/opml/export", async (request, reply) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.PODCASTS_READ);
    const query = z
      .object({
        includePrivate: z
          .enum(["true", "false"])
          .optional()
          .transform((v) => v === "true"),
      })
      .parse(request.query);

    const { xml, excludedPrivateCount } =
      await ctx.podcastDomain.exportOpmlForUser(user.id, query.includePrivate);

    return reply
      .header("content-type", "text/x-opml+xml; charset=utf-8")
      .header(
        "content-disposition",
        'attachment; filename="feylore-podcasts.opml"',
      )
      .header("x-feylore-excluded-private-count", String(excludedPrivateCount))
      .send(xml);
  });

  app.post("/api/v1/podcasts/opml/import", async (request, reply) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.PODCASTS_WRITE);
    ctx.authz.require(user, PERMISSIONS.INGEST_WRITE);
    const body = opmlImportSchema.parse(request.body);
    const data = await ctx.podcastDomain.importOpmlForUser(
      user.id,
      body.content,
      { importAsPrivate: body.importAsPrivate },
    );
    return reply.status(201).send({ data });
  });

  // --- Persistent Podcast Up Next Queue ---

  app.get("/api/v1/podcasts/queue", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.PODCASTS_READ);
    const data = await ctx.podcastDomain.getQueue(user.id);
    return { data };
  });

  app.post("/api/v1/podcasts/queue", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.PODCASTS_READ);
    const body = z
      .object({
        episodeId: z.string().uuid(),
        placement: z.enum(["next", "end"]).default("end"),
      })
      .parse(request.body);
    const data = await ctx.podcastDomain.enqueueEpisode(
      user.id,
      body.episodeId,
      body.placement,
    );
    return { data };
  });

  app.patch("/api/v1/podcasts/queue/reorder", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.PODCASTS_READ);
    const body = podcastQueueReorderSchema.parse(request.body);
    const data = await ctx.podcastDomain.reorderQueue(user.id, body.episodeIds);
    return { data };
  });

  app.delete("/api/v1/podcasts/queue/:episodeId", async (request, reply) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.PODCASTS_READ);
    const { episodeId } = z
      .object({ episodeId: z.string().uuid() })
      .parse(request.params);
    await ctx.podcastDomain.removeFromQueue(user.id, episodeId);
    return reply.status(204).send();
  });

  // --- Listening History (survives unsubscribe) ---

  app.get("/api/v1/podcasts/listening-history", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.PODCASTS_READ);
    const query = z
      .object({ limit: z.coerce.number().int().min(1).max(200).default(50) })
      .parse(request.query);
    const data = await ctx.podcastDomain.listListeningHistory(
      user.id,
      query.limit,
    );
    return { data };
  });

  // --- Per-Show Preferences, Refresh & Favorite ---

  app.patch("/api/v1/podcasts/:slug/preferences", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.PODCASTS_READ);
    const { slug } = z
      .object({ slug: z.string().min(1) })
      .parse(request.params);
    const body = updateSubscriptionPreferencesSchema.parse(request.body);
    const show = await ctx.podcasts.getShowByRef(slug, user.id);
    const data = await ctx.podcastDomain.updateSubscriptionPreferences(
      user.id,
      show.id,
      body,
    );
    return { data };
  });

  app.post("/api/v1/podcasts/:slug/refresh", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.PODCASTS_WRITE);
    const { slug } = z
      .object({ slug: z.string().min(1) })
      .parse(request.params);
    const show = await ctx.podcasts.getShowByRef(slug, user.id);
    const feed = await ctx.db.query.podcastFeeds.findFirst({
      where: eq(schema.podcastFeeds.showId, show.id),
    });
    if (!feed) {
      throw new ValidationError(
        "Local podcast show has no remote feed to refresh",
      );
    }
    const result = await runPodcastFeedSync(
      ctx.db,
      feed.id,
      ctx.search,
      ctx.coverPipeline,
      getConfigEncryptionSecret(ctx.config.SESSION_SECRET),
      ctx.notifications,
    );
    return { data: result };
  });

  app.put("/api/v1/podcasts/:slug/favorite", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.PODCASTS_READ);
    const { slug } = z
      .object({ slug: z.string().min(1) })
      .parse(request.params);
    const body = favoriteUpdateSchema.parse(request.body);
    const show = await ctx.podcasts.getShowByRef(slug, user.id);
    await ctx.userState.setFavorite(user.id, "podcast", show.id, body.favorite);
    return { data: { showId: show.id, favorite: body.favorite } };
  });

  // --- Episode State, Favorite, Listen Events, Chapters, Transcript & Bookmarks ---

  app.put("/api/v1/podcasts/episodes/:id/state", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.PODCASTS_READ);
    const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
    const body = updateEpisodeUserStateSchema.parse(request.body);
    const data = await ctx.podcastDomain.updateEpisodeUserState(
      user.id,
      id,
      body,
    );
    return { data };
  });

  app.put("/api/v1/podcasts/episodes/:id/favorite", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.PODCASTS_READ);
    const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
    const body = favoriteUpdateSchema.parse(request.body);
    await ctx.podcastDomain.assertCanAccessEpisode(user.id, id);
    await ctx.userState.setFavorite(
      user.id,
      "podcast_episode",
      id,
      body.favorite,
    );
    return { data: { episodeId: id, favorite: body.favorite } };
  });

  app.post("/api/v1/podcasts/episodes/:id/listen", async (request, reply) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.PODCASTS_READ);
    const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
    const body = logPodcastListenSchema.parse(request.body);
    const data = await ctx.podcastDomain.logListeningEvent(user.id, id, body);
    return reply.status(201).send({ data });
  });

  app.get("/api/v1/podcasts/episodes/:id/chapters", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.PODCASTS_READ);
    const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
    const query = z
      .object({
        refresh: z
          .enum(["true", "false"])
          .optional()
          .transform((v) => v === "true"),
      })
      .parse(request.query);
    const data = await ctx.podcastDomain.getOrFetchChapters(
      user.id,
      id,
      query.refresh,
    );
    return { data };
  });

  app.get("/api/v1/podcasts/episodes/:id/transcript", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.PODCASTS_READ);
    const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
    const query = z
      .object({
        q: z.string().trim().max(200).optional(),
        refresh: z
          .enum(["true", "false"])
          .optional()
          .transform((v) => v === "true"),
      })
      .parse(request.query);

    const { cues, plainText } = await ctx.podcastDomain.getOrFetchTranscript(
      user.id,
      id,
      query.refresh,
    );

    const filteredCues = query.q
      ? cues.filter(
          (c) =>
            c.text.toLowerCase().includes(query.q!.toLowerCase()) ||
            (c.speaker ?? "").toLowerCase().includes(query.q!.toLowerCase()),
        )
      : cues;

    return {
      data: {
        cues: filteredCues,
        totalCues: cues.length,
        plainText,
      },
    };
  });

  app.get("/api/v1/podcasts/episodes/:id/bookmarks", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.PODCASTS_READ);
    const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
    const data = await ctx.podcastDomain.listBookmarks(user.id, id);
    return { data };
  });

  app.post(
    "/api/v1/podcasts/episodes/:id/bookmarks",
    async (request, reply) => {
      const user = requireAuth(request);
      ctx.authz.require(user, PERMISSIONS.PODCASTS_READ);
      const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
      const body = createPodcastBookmarkSchema.parse(request.body);
      const data = await ctx.podcastDomain.createBookmark(user.id, id, body);
      return reply.status(201).send({ data });
    },
  );

  app.delete("/api/v1/podcasts/bookmarks/:id", async (request, reply) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.PODCASTS_READ);
    const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
    await ctx.podcastDomain.deleteBookmark(user.id, id);
    return reply.status(204).send();
  });

  // --- Retention Enforcement Trigger (Owner / Admin) ---

  app.post("/api/v1/podcasts/:slug/retention", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.PODCASTS_READ);
    const { slug } = z
      .object({ slug: z.string().min(1) })
      .parse(request.params);
    const show = await ctx.podcasts.getShowByRef(slug, user.id);
    const data = await ctx.podcastDomain.enforceRetentionForShow(show.id);
    return { data };
  });
}
