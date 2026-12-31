import Fastify from "fastify";
import cookie from "@fastify/cookie";
import cors from "@fastify/cors";
import helmet from "@fastify/helmet";
import {
  productionContentSecurityPolicy,
  readerHostContentSecurityPolicyHeader,
} from "./content-security-policy.js";
import rateLimit from "@fastify/rate-limit";
import fastifyStatic from "@fastify/static";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { loadConfig } from "../config.js";
import { createPool, createDb } from "../db/client.js";
import { bootstrapRbac } from "../db/bootstrap.js";
import { initializeDemoData } from "../db/demo-seed.js";
import { createContext } from "../context.js";
import { bootstrapStorageLocations } from "../modules/intake/bootstrap.js";
import { ensureDefaultMetadataProviders } from "../modules/metadata/ensure-default-providers.js";
import { registerAuthHooks } from "./auth-hooks.js";
import { registerRoutes } from "./routes.js";
import { errorHandler } from "./errors.js";
import multipart from "@fastify/multipart";
import type { PoolClient } from "pg";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

export async function buildApp(options: { rateLimitMax?: number } = {}) {
  const config = loadConfig();
  const pool = createPool(config.DATABASE_URL);
  const db = createDb(pool);
  await bootstrapRbac(db);
  if (config.SEED_MODE === "demo") await initializeDemoData(db);
  const ctx = createContext(config, db);
  await ensureDefaultMetadataProviders(ctx.metadata, ctx.metadataRegistry);
  await ctx.files.loadStorageLocations();
  if (config.NODE_ENV === "production") await ctx.jobs.start();
  await bootstrapStorageLocations(db, config, ctx.files, ctx.libraries);
  await ctx.files.loadStorageLocations();

  const app = Fastify({
    logger:
      config.NODE_ENV === "test"
        ? false
        : {
            redact: [
              "req.headers.authorization",
              "req.headers.cookie",
              "res.headers.set-cookie",
              "password",
              "token",
              "apiKey",
            ],
            serializers: {
              req: (request) => ({
                method: request.method,
                url: request.url?.split("?")[0],
              }),
            },
          },
  });
  ctx.jobs.execution.logs.setLogger(app.log);

  await app.register(helmet, {
    contentSecurityPolicy:
      config.NODE_ENV === "production"
        ? productionContentSecurityPolicy
        : false,
  });
  if (config.NODE_ENV === "production") {
    app.addHook("onSend", async (request, reply, payload) => {
      if (
        request.method === "GET" &&
        request.url.startsWith("/read/") &&
        !request.url.startsWith("/api/")
      ) {
        reply.header(
          "Content-Security-Policy",
          readerHostContentSecurityPolicyHeader,
        );
      }
      return payload;
    });
  }
  await app.register(cors, {
    origin: config.APP_URL
      ? config.NODE_ENV === "production"
        ? [config.APP_URL]
        : [config.APP_URL, "http://localhost:5173"]
      : config.NODE_ENV === "production"
        ? false
        : true,
    credentials: true,
  });
  await app.register(cookie);
  const rateLimitBaseMax =
    config.NODE_ENV === "test" ? (options.rateLimitMax ?? 200) : 200;
  const sessionCookieName = ctx.auth.cookieName;
  const getRateLimitTier = (request: {
    method: string;
    url: string;
    routeOptions: { url?: string };
    cookies?: Record<string, string | undefined>;
    headers: Record<string, string | string[] | undefined>;
  }): "auth" | "media" | "read" | "write" | "anon" => {
    const pathname = (
      request.routeOptions.url ??
      request.url.split("?")[0] ??
      request.url
    ).toLowerCase();
    if (
      pathname.startsWith("/api/v1/auth/login") ||
      pathname.startsWith("/api/v1/auth/setup") ||
      pathname.startsWith("/api/v1/auth/password") ||
      pathname.startsWith("/api/v1/auth/oidc")
    ) {
      return "auth";
    }
    const hasSession = Boolean(
      request.cookies?.[sessionCookieName] || request.headers.authorization,
    );
    if (!hasSession) {
      return "anon";
    }
    const isRead = request.method === "GET" || request.method === "HEAD";
    if (
      isRead &&
      (pathname.startsWith("/api/v1/video/sessions/") ||
        pathname.startsWith("/api/v1/video/files/") ||
        pathname.startsWith("/api/v1/covers/") ||
        (pathname.startsWith("/api/v1/files/") &&
          (pathname.endsWith("/stream") || pathname.endsWith("/download"))) ||
        (pathname.startsWith("/api/v1/people/") &&
          pathname.endsWith("/photo")) ||
        (pathname.startsWith("/api/v1/shelves/") &&
          pathname.endsWith("/artwork")))
    ) {
      return "media";
    }
    if (
      isRead ||
      (request.method === "PUT" && pathname === "/api/v1/playback/progress")
    ) {
      return "read";
    }
    return "write";
  };

  await app.register(rateLimit, {
    // Integration suites may use a larger budget to exercise many routes in
    // one process. Never allow that test seam to change production limits.
    max: (request) => {
      const tier = getRateLimitTier(request);
      if (tier === "auth" || tier === "anon") return rateLimitBaseMax;
      if (tier === "media") return Math.max(rateLimitBaseMax, 1800);
      if (tier === "read") return Math.max(rateLimitBaseMax, 1200);
      return Math.max(rateLimitBaseMax, 400);
    },
    keyGenerator: (request) => {
      const tier = getRateLimitTier(request);
      if (tier === "auth" || tier === "anon") {
        return `${tier}:${request.ip}`;
      }
      const token = request.cookies?.[sessionCookieName];
      const sessionHint = token ? token.slice(-16) : "auth";
      return `${tier}:${request.ip}:${sessionHint}`;
    },
    timeWindow: "1 minute",
    // The global budget protects API work. Built assets, SPA navigation and
    // health probes must not consume it or strand the client before API use.
    allowList: (request) => {
      const route = request.routeOptions.url;
      let pathname = request.url.split("?")[0] ?? request.url;
      if (!route) {
        try {
          pathname = decodeURIComponent(pathname);
        } catch {
          // Malformed paths are charged rather than accidentally exempted.
          return false;
        }
      }
      const isApi = route
        ? route.startsWith("/api/")
        : pathname.startsWith("/api/");
      // Matched requests use the route template; unmatched requests classify
      // their decoded path so unknown API routes are charged while SPA paths
      // remain exempt. This also handles encoded spellings normalized by the
      // router before route matching.
      return !isApi && (request.method === "GET" || request.method === "HEAD");
    },
  });
  await app.register(multipart, {
    limits: {
      fileSize: config.MAX_UPLOAD_BYTES,
      files: config.MAX_UPLOAD_FILES,
    },
  });

  registerAuthHooks(app, ctx.auth, config);
  app.setErrorHandler(errorHandler);
  await registerRoutes(app, ctx);
  if (config.NODE_ENV !== "test") {
    await ctx.realtime.startListener();
  }

  // Register built-in fonts (safe to fail when assets are absent).
  await ctx.fonts.ensureBuiltins().catch((err) => {
    app.log.warn({ err }, "Failed to register built-in fonts");
  });

  app.get("/health/live", async () => ({ status: "ok" }));
  const readinessCacheMs = 1000;
  let readinessCheckedAt = 0;
  let readinessAvailable = false;
  let readinessCheck: Promise<boolean> | null = null;
  app.get("/health/ready", async (_request, reply) => {
    if (Date.now() - readinessCheckedAt >= readinessCacheMs) {
      readinessCheck ??= (async () => {
        let client: PoolClient | null = null;
        let available = false;
        let queryTimeout: ReturnType<typeof setTimeout> | undefined;
        try {
          client = await pool.connect();
          await Promise.race([
            client.query("SELECT 1"),
            new Promise<never>((_resolve, reject) => {
              queryTimeout = setTimeout(
                () => reject(new Error("Readiness query timed out")),
                1500,
              );
            }),
          ]);
          if (queryTimeout) clearTimeout(queryTimeout);
          client.release();
          client = null;
          available = true;
        } catch (error) {
          if (queryTimeout) clearTimeout(queryTimeout);
          // A timed-out query may still be running on the server. Destroy its
          // client so it cannot remain checked out or return to the idle pool.
          if (client) {
            client.release(
              error instanceof Error ? error : new Error(String(error)),
            );
            client = null;
          }
        } finally {
          readinessAvailable = available;
          readinessCheckedAt = Date.now();
          readinessCheck = null;
        }
        return available;
      })();
      await readinessCheck;
    }
    if (!readinessAvailable) {
      return reply.status(503).send({ status: "unavailable" });
    }
    return { status: "ok" };
  });

  if (config.NODE_ENV === "production") {
    const webRoot = path.resolve(__dirname, "../../../web");
    await app.register(fastifyStatic, { root: webRoot, prefix: "/" });
    app.setNotFoundHandler((request, reply) => {
      if (
        request.url.startsWith("/api/") ||
        request.url.startsWith("/health/") ||
        request.method !== "GET" ||
        !request.headers.accept?.includes("text/html")
      ) {
        return reply
          .status(404)
          .send({ error: { code: "NOT_FOUND", message: "Not found" } });
      }
      return reply.sendFile("index.html");
    });
  }

  app.addHook("onClose", async () => {
    await ctx.realtime.stop();
    await ctx.videoTranscode.stopAll();
    await ctx.jobs.stop();
    await pool.end();
  });

  return { app, ctx, pool };
}
