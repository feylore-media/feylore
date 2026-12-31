import { and, desc, eq, gte, isNull } from "drizzle-orm";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";
import * as schema from "../db/schema.js";
import type { AppContext } from "../context.js";
import { PERMISSIONS } from "../../shared/permissions.js";

/**
 * gPodder API v2 compatibility endpoints for external podcast clients
 * (AntennaPod, Kasts, Podcast Addict, gPodder).
 *
 * Security invariants:
 * - Authenticates strictly via dedicated revocable `gpodder` client app
 *   passwords (`client_app_credentials`, clientType="gpodder") via HTTP Basic.
 *   Primary account passwords are NEVER accepted.
 * - Enforces capability-based permissions (PODCASTS_READ / PODCASTS_WRITE).
 * - Private feeds (`isPrivate = true` / `ownerUserId != null`) are NEVER
 *   exported over gPodder to prevent leaking private credentials/URLs.
 * - Episode progress sync preserves intentional rewinds, repeated listens,
 *   manual completion, and idempotent duplicate actions rather than naive LWW.
 */
export function registerGpodderRoutes(app: FastifyInstance, ctx: AppContext) {
  async function authenticateGpodder(
    request: FastifyRequest,
    pathUsername: string,
  ): Promise<{ userId: string; username: string } | null> {
    const authHeader = request.headers.authorization;
    if (!authHeader?.startsWith("Basic ")) return null;
    let decoded: string;
    try {
      decoded = Buffer.from(authHeader.slice(6).trim(), "base64").toString(
        "utf8",
      );
    } catch {
      return null;
    }
    const colonIdx = decoded.indexOf(":");
    if (colonIdx < 0) return null;
    const username = decoded.slice(0, colonIdx);
    const password = decoded.slice(colonIdx + 1);
    if (username.toLowerCase() !== pathUsername.toLowerCase()) return null;

    const verified = await ctx.clientCredentials.verifyClientPassword(
      "gpodder",
      username,
      password,
    );
    if (!verified) return null;

    const userRow = await ctx.db.query.users.findFirst({
      where: eq(schema.users.id, verified.userId),
    });
    if (!userRow || userRow.disabledAt) return null;
    const perms = await ctx.authz.loadUserPermissions(verified.userId);
    if (!perms.has(PERMISSIONS.PODCASTS_READ)) {
      return null;
    }
    return { userId: userRow.id, username: userRow.username };
  }

  // 1. Auth login / logout
  app.post("/api/2/auth/:username/login.json", async (request, reply) => {
    const { username } = z
      .object({ username: z.string().min(1) })
      .parse(request.params);
    const auth = await authenticateGpodder(request, username);
    if (!auth) return reply.status(401).send({ error: "Unauthorized" });
    return reply.status(200).send({ status: "ok", username: auth.username });
  });

  app.post("/api/2/auth/:username/logout.json", async (_request, reply) => {
    return reply.status(200).send({ status: "ok" });
  });

  // 2. Devices list
  app.get("/api/2/devices/:username.json", async (request, reply) => {
    const { username } = z
      .object({ username: z.string().min(1) })
      .parse(request.params);
    const auth = await authenticateGpodder(request, username);
    if (!auth) return reply.status(401).send({ error: "Unauthorized" });
    return [
      {
        id: "feylore-default",
        caption: "Feylore",
        type: "other",
        subscriptions: 0,
      },
    ];
  });

  // 3. Simple Subscriptions List (public feeds only — private feeds excluded!)
  app.get("/subscriptions/:username/:device.json", async (request, reply) => {
    const { username } = z
      .object({ username: z.string().min(1), device: z.string().min(1) })
      .parse(request.params);
    const auth = await authenticateGpodder(request, username);
    if (!auth) return reply.status(401).send({ error: "Unauthorized" });

    const rows = await ctx.db
      .select({
        feedUrl: schema.podcastFeeds.feedUrl,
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
      .where(
        and(
          eq(schema.podcastSubscriptions.userId, auth.userId),
          eq(schema.podcastShows.isPrivate, false),
          isNull(schema.podcastFeeds.ownerUserId),
        ),
      );
    return rows.map((r) => r.feedUrl);
  });

  // 4. Subscription Delta Sync (GET & POST)
  app.get(
    "/api/2/subscriptions/:username/:device.json",
    async (request, reply) => {
      const { username } = z
        .object({ username: z.string().min(1), device: z.string().min(1) })
        .parse(request.params);
      const auth = await authenticateGpodder(request, username);
      if (!auth) return reply.status(401).send({ error: "Unauthorized" });

      const query = z
        .object({ since: z.coerce.number().int().min(0).default(0) })
        .parse(request.query);
      const sinceDate = new Date(query.since * 1000);

      const rows = await ctx.db
        .select({
          feedUrl: schema.podcastFeeds.feedUrl,
          subscribedAt: schema.podcastSubscriptions.subscribedAt,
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
        .where(
          and(
            eq(schema.podcastSubscriptions.userId, auth.userId),
            eq(schema.podcastShows.isPrivate, false),
            isNull(schema.podcastFeeds.ownerUserId),
            gte(schema.podcastSubscriptions.subscribedAt, sinceDate),
          ),
        );

      return {
        add: rows.map((r) => r.feedUrl),
        remove: [],
        timestamp: Math.floor(Date.now() / 1000),
      };
    },
  );

  app.post(
    "/api/2/subscriptions/:username/:device.json",
    async (request, reply) => {
      const { username } = z
        .object({ username: z.string().min(1), device: z.string().min(1) })
        .parse(request.params);
      const auth = await authenticateGpodder(request, username);
      if (!auth) return reply.status(401).send({ error: "Unauthorized" });

      const perms = await ctx.authz.loadUserPermissions(auth.userId);
      if (!perms.has(PERMISSIONS.PODCASTS_WRITE)) {
        return reply.status(403).send({ error: "Forbidden" });
      }

      const body = z
        .object({
          add: z.array(z.string().url()).default([]),
          remove: z.array(z.string().url()).default([]),
        })
        .parse(request.body ?? {});

      for (const feedUrl of body.add.slice(0, 50)) {
        const existingFeed = await ctx.db.query.podcastFeeds.findFirst({
          where: and(
            eq(schema.podcastFeeds.feedUrl, feedUrl),
            isNull(schema.podcastFeeds.ownerUserId),
          ),
        });
        if (existingFeed?.showId) {
          await ctx.db
            .insert(schema.podcastSubscriptions)
            .values({ userId: auth.userId, showId: existingFeed.showId })
            .onConflictDoNothing();
        }
      }

      for (const feedUrl of body.remove.slice(0, 50)) {
        const existingFeed = await ctx.db.query.podcastFeeds.findFirst({
          where: and(
            eq(schema.podcastFeeds.feedUrl, feedUrl),
            isNull(schema.podcastFeeds.ownerUserId),
          ),
        });
        if (existingFeed?.showId) {
          await ctx.db
            .delete(schema.podcastSubscriptions)
            .where(
              and(
                eq(schema.podcastSubscriptions.userId, auth.userId),
                eq(schema.podcastSubscriptions.showId, existingFeed.showId),
              ),
            );
        }
      }

      return {
        timestamp: Math.floor(Date.now() / 1000),
        update_urls: [],
      };
    },
  );

  // 5. Episode Action Sync (GET & POST — handles play, rewind, repeat, complete, duplicate prevention)
  app.get("/api/2/episodes/:username.json", async (request, reply) => {
    const { username } = z
      .object({ username: z.string().min(1) })
      .parse(request.params);
    const auth = await authenticateGpodder(request, username);
    if (!auth) return reply.status(401).send({ error: "Unauthorized" });

    const query = z
      .object({ since: z.coerce.number().int().min(0).default(0) })
      .parse(request.query);
    const sinceDate = new Date(query.since * 1000);

    const rows = await ctx.db
      .select({
        event: schema.consumptionSessions,
        episode: schema.podcastEpisodes,
        feed: schema.podcastFeeds,
        show: schema.podcastShows,
      })
      .from(schema.consumptionSessions)
      .innerJoin(
        schema.podcastEpisodes,
        eq(schema.consumptionSessions.workId, schema.podcastEpisodes.id),
      )
      .innerJoin(
        schema.podcastShows,
        eq(schema.podcastEpisodes.showId, schema.podcastShows.id),
      )
      .innerJoin(
        schema.podcastFeeds,
        eq(schema.podcastFeeds.showId, schema.podcastShows.id),
      )
      .where(
        and(
          eq(schema.consumptionSessions.userId, auth.userId),
          eq(schema.consumptionSessions.mediaType, "podcasts"),
          eq(schema.consumptionSessions.workType, "podcast_episode"),
          isNull(schema.consumptionSessions.dismissedAt),
          eq(schema.podcastShows.isPrivate, false),
          isNull(schema.podcastFeeds.ownerUserId),
          gte(schema.consumptionSessions.endedAt, sinceDate),
        ),
      )
      .orderBy(desc(schema.consumptionSessions.endedAt))
      .limit(200);

    return {
      actions: rows.map(({ event, episode, feed }) => {
        const orig = (event.originalValuesJson ?? {}) as {
          mediaPositionSeconds?: number;
          durationSeconds?: number | null;
        };
        const mediaPos = orig.mediaPositionSeconds ?? 0;
        const activeSeconds = event.activeDurationSeconds ?? 0;
        return {
          podcast: feed.feedUrl,
          episode: episode.enclosureUrl ?? episode.guid,
          guid: episode.guid,
          action: "play",
          timestamp: (event.endedAt ?? event.startedAt).toISOString(),
          started: Math.max(0, mediaPos - activeSeconds),
          position: mediaPos,
          total: orig.durationSeconds ?? episode.durationSeconds ?? 0,
        };
      }),
      timestamp: Math.floor(Date.now() / 1000),
    };
  });

  app.post("/api/2/episodes/:username.json", async (request, reply) => {
    const { username } = z
      .object({ username: z.string().min(1) })
      .parse(request.params);
    const auth = await authenticateGpodder(request, username);
    if (!auth) return reply.status(401).send({ error: "Unauthorized" });

    const actionSchema = z.object({
      podcast: z.string().url(),
      episode: z.string().min(1),
      guid: z.string().optional(),
      action: z.enum(["play", "download", "delete", "new"]),
      timestamp: z.string().optional(),
      started: z.number().int().min(0).optional(),
      position: z.number().int().min(0).optional(),
      total: z.number().int().min(0).optional(),
    });
    const actions = z
      .array(actionSchema)
      .max(200)
      .parse(request.body ?? []);

    for (const act of actions) {
      const feed = await ctx.db.query.podcastFeeds.findFirst({
        where: and(
          eq(schema.podcastFeeds.feedUrl, act.podcast),
          isNull(schema.podcastFeeds.ownerUserId),
        ),
      });
      if (!feed?.showId) continue;

      const episodes = await ctx.db
        .select()
        .from(schema.podcastEpisodes)
        .where(eq(schema.podcastEpisodes.showId, feed.showId));

      const matched = episodes.find(
        (e) =>
          (act.guid && e.guid === act.guid) ||
          e.enclosureUrl === act.episode ||
          e.guid === act.episode,
      );
      if (!matched) continue;

      if (act.action === "new") {
        await ctx.podcastDomain.updateEpisodeUserState(
          auth.userId,
          matched.id,
          {
            inboxStatus: "new",
          },
        );
        continue;
      }
      if (act.action === "delete") {
        await ctx.podcastDomain.updateEpisodeUserState(
          auth.userId,
          matched.id,
          {
            inboxStatus: "archived",
          },
        );
        continue;
      }
      if (act.action === "play") {
        const position = act.position ?? 0;
        const started = act.started ?? 0;
        const total = act.total ?? matched.durationSeconds ?? 0;
        const isRewind = started > position;
        const actualListenedSeconds = Math.max(0, position - started);
        const completed = total > 0 && position >= Math.floor(total * 0.95);
        const actionId = `gpodder:${matched.id}:${act.timestamp ?? "0"}:${position}:${started}`;

        await ctx.podcastDomain.logListeningEvent(auth.userId, matched.id, {
          actualListenedSeconds,
          mediaPositionSeconds: position,
          completed,
          source: "gpodder",
          actionType: completed ? "complete" : isRewind ? "rewind" : "play",
          clientActionId: actionId,
          playedAt:
            act.timestamp && !Number.isNaN(Date.parse(act.timestamp))
              ? new Date(act.timestamp).toISOString()
              : undefined,
        });

        // Update progress locator cleanly (respecting intentional rewind and completion)
        if (matched.representationId) {
          await ctx.userState.setProgress(
            auth.userId,
            "podcast_episode",
            matched.id,
            {
              kind: "playback",
              positionSeconds: position,
              durationSeconds: total || undefined,
              completed,
            },
            matched.representationId,
          );
        }
      }
    }

    return {
      timestamp: Math.floor(Date.now() / 1000),
      update_urls: [],
    };
  });
}
