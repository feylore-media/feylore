import { registerMaintenanceHandlers } from "./modules/jobs/maintenance.js";
import { registerUpdateHandler } from "./modules/jobs/update-check.js";
import { loadConfig } from "./config.js";
import { createPool, createDb } from "./db/client.js";
import { createContext } from "./context.js";
import { registerJobHandlers } from "./modules/jobs/service.js";
import { bootstrapStorageLocations } from "./modules/intake/bootstrap.js";
import { ensureDefaultMetadataProviders } from "./modules/metadata/ensure-default-providers.js";
import { startPublicationFeedSweep } from "./modules/subscriptions/worker-sweep.js";
import { startLiveTvRefreshSweep } from "./modules/tv/live-tv/worker-sweep.js";
import { startClubScheduleSweep } from "./modules/clubs/worker-sweep.js";
import { startChallengeSweep } from "./modules/challenges/worker-sweep.js";
import { applyStartupMigrations } from "./db/startup-migrations.js";
import { registerGoodreadsImportHandler } from "./modules/imports/goodreads-task.js";
import { createServer } from "node:http";
import Fastify from "fastify";

async function main() {
  const config = loadConfig();
  const pool = createPool(config.DATABASE_URL);
  if (config.NODE_ENV === "production") await applyStartupMigrations(pool);
  const db = createDb(pool);
  const ctx = createContext(config, db);
  ctx.jobs.execution.logs.setLogger(Fastify({ logger: true }).log);
  await ensureDefaultMetadataProviders(ctx.metadata, ctx.metadataRegistry);

  await ctx.jobs.start();
  await ctx.files.loadStorageLocations();
  await bootstrapStorageLocations(db, config, ctx.files, ctx.libraries);
  await ctx.files.loadStorageLocations();

  await registerJobHandlers(
    ctx.jobs,
    ctx.files,
    ctx.books,
    ctx.audiobooks,
    ctx.movies,
    ctx.tv,
    ctx.comics,
    ctx.podcasts,
    ctx.people,
    ctx.music,
    ctx.metadata,
    ctx.metadataPolicy,
    ctx.metadataCanonical,
    ctx.metadataRegistry,
    ctx.metadataFormatting,
    ctx.coverPipeline,
    ctx.db,
    ctx.downloads,
    ctx.representations,
    ctx.epubPublication,
    ctx.playback,
    ctx.search,
    {
      scan: async (payload, signal) => {
        await ctx.intake.scanDirectory({
          userId: String(payload.userId),
          libraryId: String(payload.libraryId),
          storageLocationId: String(payload.storageLocationId),
          relativePath:
            typeof payload.relativePath === "string"
              ? payload.relativePath
              : undefined,
          sourceKind: "scan",
          presetId:
            typeof payload.presetId === "string" ? payload.presetId : undefined,
          options:
            payload.options && typeof payload.options === "object"
              ? (payload.options as Record<string, unknown>)
              : undefined,
          signal,
        });
      },
      convert: async (payload, signal) => {
        if (payload.targetFormat === "cbz" || payload.archiveAction) {
          const { runComicArchiveJob } =
            await import("./modules/comics/archive-operations.js");
          return runComicArchiveJob(ctx, payload, signal);
        }
        if (payload.targetFormat === "m4b" || payload.audiobookAction) {
          const { runAudiobookM4bJob } =
            await import("./modules/audiobooks/m4b-operations.js");
          await runAudiobookM4bJob(ctx, payload, signal);
          return;
        }
        await ctx.conversion.convertRepresentation(
          String(payload.representationId),
          {
            validateOutput: payload.validateOutput === true,
            signal,
          },
        );
      },
      align: async (payload, signal) => {
        await ctx.alignment.alignBookWithAudiobook({
          bookId: String(payload.bookId),
          audiobookId: String(payload.audiobookId),
          bookRepresentationId:
            typeof payload.bookRepresentationId === "string"
              ? payload.bookRepresentationId
              : undefined,
          audiobookRepresentationId:
            typeof payload.audiobookRepresentationId === "string"
              ? payload.audiobookRepresentationId
              : undefined,
          signal,
        });
      },
      organize: async (payload, signal) => {
        await ctx.organization.organizeRepresentation({
          representationId: String(payload.representationId),
          destinationStorageId:
            typeof payload.destinationStorageId === "string"
              ? payload.destinationStorageId
              : undefined,
          template:
            typeof payload.template === "string" ? payload.template : undefined,
          signal,
        });
      },
    },
    ctx.metadataPersistenceSync,
    ctx.mail,
    config.APP_URL,
  );

  await registerMaintenanceHandlers(ctx);
  const stopGoodreadsImportCleanup = await registerGoodreadsImportHandler(ctx);
  await registerUpdateHandler(ctx);

  // Start lightweight watched-folder monitoring only for configured enabled watch roots (zero idle polling)
  await ctx.intakeWatcher.start();

  // Bounded periodic enrichment tick (every 5 min; skips DB writes when disabled or idle)
  const enrichment = setInterval(() => {
    void ctx.metadata
      .enrichment!.tick()
      .catch(
        () =>
          void ctx.jobs.execution.logs.record(
            "error",
            "metadata",
            "enrichment.dispatch.failed",
          ),
      );
  }, 5 * 60_000);
  enrichment.unref();

  // Only start module-specific periodic sweeps for enabled modules (ADR-05)
  const enabledModules = await ctx.systemSettings
    .getEnabledModules()
    .catch(() => ["books", "audiobooks", "music", "video"] as string[]);
  const stopPodcastSweep = startPublicationFeedSweep(
    ctx.podcasts,
    ctx.jobs.execution.logs,
    enabledModules.includes("comics"),
  );
  const stopLiveTvSweep = enabledModules.includes("video")
    ? startLiveTvRefreshSweep(ctx.liveTv, ctx.jobs.execution.logs)
    : () => {};
  const stopClubScheduleSweep = startClubScheduleSweep(
    ctx.clubSchedules,
    ctx.clubSelection,
    ctx.jobs.execution.logs,
    ctx.playbackParties,
  );
  const stopChallengeSweep = startChallengeSweep(
    ctx.challenges,
    ctx.jobs.execution.logs,
  );
  const presenceSweep = setInterval(() => {
    void Promise.all([
      ctx.presence.expireStaleSessions(),
      ctx.presence.pruneOldSessions(),
    ]).catch(() => undefined);
  }, 15 * 60_000);
  presenceSweep.unref();

  const reminderSweep = setInterval(() => {
    void ctx.reminders.processDueReminders().catch(() => undefined);
  }, 60_000);
  reminderSweep.unref();

  const digestSweep = setInterval(() => {
    void ctx.reminders.processDueDigests().catch(() => undefined);
  }, 15 * 60_000);
  digestSweep.unref();

  const health = createServer(async (request, response) => {
    if (request.url !== "/health/ready") {
      response.writeHead(404).end();
      return;
    }
    try {
      await pool.query("SELECT 1");
      response.writeHead(200).end("ok");
    } catch {
      response.writeHead(503).end("unavailable");
    }
  });
  await new Promise<void>((resolve, reject) => {
    health.once("error", reject);
    health.listen(3001, "127.0.0.1", resolve);
  });

  await ctx.jobs.execution.logs.record("info", "worker", "worker.started", {
    workerId: ctx.jobs.execution.workerIdentity,
  });

  const shutdown = async () => {
    clearInterval(enrichment);
    clearInterval(presenceSweep);
    await new Promise<void>((resolve, reject) =>
      health.close((error) => (error ? reject(error) : resolve())),
    );
    stopPodcastSweep();
    stopLiveTvSweep();
    await ctx.liveTv.close();
    ctx.channelRealtime.closeAll();
    stopClubScheduleSweep();
    stopChallengeSweep();
    stopGoodreadsImportCleanup();
    await ctx.intakeWatcher.stop();
    await ctx.jobs.stop();
    await pool.end();
    process.exit(0);
  };
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
}

main().catch(() => {
  console.error(
    JSON.stringify({ component: "worker", event: "worker.startup.failed" }),
  );
  process.exit(1);
});
