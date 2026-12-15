import { setTimeout as delay } from "node:timers/promises";
import { z } from "zod";
import { createDb, createPool } from "../../src/server/db/client.js";
import { systemSettings } from "../../src/server/db/schema.js";
import { executionScope } from "../../src/server/db/execution-fence.js";
import { JobService } from "../../src/server/modules/jobs/service.js";
import { builtInTasks } from "../../src/server/modules/jobs/registry.js";
import { IngestionStateService } from "../../src/server/modules/ingest/state-service.js";
import { createContext } from "../../src/server/context.js";
import fs from "node:fs/promises";
import { StorageAdapter } from "../../src/server/modules/storage/adapter.js";
import { PostgresSearchIndex } from "../../src/server/modules/search/index.js";
import { loadConfig } from "../../src/server/config.js";
import { TaskFailure } from "../../src/server/modules/jobs/execution.js";
import { IngestionGroupService } from "../../src/server/modules/ingest/group-service.js";
import { recoverIncompleteIngestItems } from "../../src/server/modules/ingest/recovery.js";
import { runDownloadPrepare } from "../../src/server/modules/downloads/prepare.js";

export const task = "test.execution";
export function registry() {
  const registry = builtInTasks();
  registry.register({
    key: task,
    version: 1,
    queue: task,
    input: z.object({
      mode: z.enum([
        "finish",
        "hold",
        "crash",
        "stale",
        "pipeline",
        "cleanup",
        "intake",
        "watched-intake",
      ]),
      itemId: z.string().uuid().optional(),
      watched: z
        .object({
          ingestRootId: z.string().uuid(),
          storageLocationId: z.string().uuid(),
          relativePath: z.string(),
          originalFilename: z.string(),
        })
        .optional(),
      intake: z
        .object({
          uploadId: z.string().uuid(),
          storageLocationId: z.string().uuid(),
          relativePath: z.string(),
          originalFilename: z.string(),
          size: z.number(),
          checksum: z.string(),
          userId: z.string().uuid(),
          targetLibraryId: z.string().uuid(),
          groupId: z.string().uuid(),
          memberName: z.string(),
        })
        .optional(),
    }),
    resource: "test-worker",
    concurrency: 1,
    priority: "bulk",
    cancellation: "cooperative",
    maxAttempts: 2,
  });
  return registry;
}

async function worker() {
  const pool = createPool(process.env.FEYLORE_EXECUTION_TEST_URL!);
  const db = createDb(pool);
  const jobs = new JobService(
    db,
    process.env.FEYLORE_EXECUTION_TEST_URL!,
    registry(),
  );
  let release: (() => void) | undefined;
  process.on("message", async (message) => {
    if (
      typeof message === "object" &&
      message &&
      "delivery" in message &&
      "runId" in message
    ) {
      await jobs.execution.deliver(
        task,
        String(message.delivery),
        String(message.runId),
      );
    }
    if (message === "release") release?.();
    if (message === "stop") {
      release?.();
      await jobs.stop();
      await pool.end();
      process.disconnect?.();
    }
  });
  const boundary = process.env.FEYLORE_TEST_BOUNDARY;
  const pause = async (name: string) => {
    if (boundary !== name) return;
    process.send?.({
      event: "boundary",
      id: executionScope.getStore()!.runId,
      name,
    });
    await new Promise<void>((resolve) => {
      release = resolve;
    });
    release = undefined;
  };
  const finalize = StorageAdapter.prototype.finalizeOwnedCopy;
  if (process.env.FEYLORE_TEST_NO_HARDLINKS === "true")
    fs.link = async () => {
      throw Object.assign(new Error("Simulated unsupported hardlinks"), {
        code: "ENOTSUP",
      });
    };
  const attach = IngestionGroupService.prototype.attach;
  IngestionGroupService.prototype.attach = async function (...args) {
    await pause("before-group-attach");
    return attach.apply(this, args);
  };
  const unlink = fs.unlink;
  fs.unlink = async (full) => {
    await unlink(full);
    if (String(full).includes(".ingest-extract"))
      await pause("during-extraction-cleanup");
  };
  StorageAdapter.prototype.finalizeOwnedCopy = async function (...args) {
    if (args[2]) await pause("before-final-copy");
    await pause("before-finalization");
    await finalize.apply(this, args);
    if (args[2]) await pause("after-final-copy");
    await pause("after-finalization-link");
  };
  const publicationIntent = IngestionStateService.prototype.publicationIntent;
  IngestionStateService.prototype.publicationIntent = async function (...args) {
    await publicationIntent.apply(this, args);
    await pause("after-finalization");
  };
  const upsert = PostgresSearchIndex.prototype.upsert;
  PostgresSearchIndex.prototype.upsert = async function (...args) {
    await pause("during-publication");
    return upsert.apply(this, args);
  };
  const checkpoint = IngestionStateService.prototype.checkpoint;
  IngestionStateService.prototype.checkpoint = async function (...args) {
    const row = await db.$client.query(
      "SELECT stage FROM ingestion_stage_attempts WHERE id=$1",
      [args[0]],
    );
    if (row.rows[0]?.stage === "publication" && args[1] === "completed")
      await pause("after-publication");
    return checkpoint.apply(this, args);
  };
  const open = fs.open;
  fs.open = async (...args) => {
    if (
      process.env.FEYLORE_TEST_DENY_SOURCE_READ === "true" &&
      args[1] === "r" &&
      String(args[0]).includes("feylore-ingest-")
    )
      throw Object.assign(
        new Error("Simulated source read permission denial"),
        { code: "EACCES" },
      );
    const handle = await open(...args);
    if (
      args[1] === "r+" &&
      !String(args[0]).includes(".ingest") &&
      ["partial-final-copy", "disk-full-final"].includes(boundary ?? "")
    ) {
      const write = handle.writeFile.bind(handle);
      handle.writeFile = async (data, options) => {
        if (Buffer.isBuffer(data)) {
          await write(
            data.subarray(0, Math.max(1, Math.floor(data.length / 2))),
            options,
          );
          if (boundary === "disk-full-final")
            throw Object.assign(
              new Error("Simulated final-copy disk exhaustion"),
              { code: "ENOSPC" },
            );
          await pause("partial-final-copy");
        } else await write(data, options);
      };
    }
    if (args[1] === "wx" && String(args[0]).includes(".ingest-extract")) {
      await pause("after-extraction-create");
      if (boundary === "partial-extraction-write") {
        const write = handle.writeFile.bind(handle);
        handle.writeFile = async (data, options) => {
          if (Buffer.isBuffer(data) && data.length > 16384) {
            await write(data.subarray(0, Math.floor(data.length / 2)), options);
            await pause("partial-extraction-write");
          } else await write(data, options);
        };
      }
      const sync = handle.sync.bind(handle);
      handle.sync = async () => {
        await sync();
        await pause("during-extraction");
      };
    }
    if (
      args[1] === "wx" &&
      String(args[0]).includes(".ingest") &&
      !String(args[0]).includes(".ingest-extract")
    )
      await pause("after-temporary-create");
    if (args[1] === "r+" && String(args[0]).includes(".ingest")) {
      const write = handle.writeFile.bind(handle);
      handle.writeFile = async (data, options) => {
        if (boundary === "partial-copy" && Buffer.isBuffer(data)) {
          await write(
            data.subarray(0, Math.max(1, Math.floor(data.length / 2))),
            options,
          );
          await pause("partial-copy");
        } else if (boundary === "disk-full") {
          await write(Buffer.from("partial"), options);
          throw Object.assign(new Error("test disk exhaustion"), {
            code: "ENOSPC",
          });
        } else await write(data, options);
      };
      const sync = handle.sync.bind(handle);
      handle.sync = async () => {
        await sync();
        await pause("after-copy");
      };
    }
    return handle;
  };
  const move = StorageAdapter.prototype.move;
  StorageAdapter.prototype.move = async function (...args) {
    await move.apply(this, args);
    if (args[1].includes(".ingest-retired"))
      await pause("after-retirement-move");
  };
  const remove = StorageAdapter.prototype.delete;
  StorageAdapter.prototype.delete = async function (relativePath) {
    if (relativePath.includes(".ingest-retired"))
      await pause("before-retirement-delete");
    await remove.call(this, relativePath);
    if (relativePath.includes(".ingest-retired"))
      await pause("after-retirement-delete");
  };
  await jobs.start();
  if (process.env.FEYLORE_TEST_INGEST_BUILTIN === "true") {
    const ctx = createContext(loadConfig(), db);
    await jobs.execution.register("download.prepare", async (data) => {
      await runDownloadPrepare(
        jobs,
        ctx.downloads,
        ctx.files,
        ctx.representations,
        ctx.epubPublication,
        ctx.playback,
        {
          ...(data as {
            downloadId: string;
            fileId: string;
            userId: string;
            representationId?: string;
          }),
          feyloreJobId: executionScope.getStore()!.runId,
        },
      );
    });
    await jobs.execution.register("ingest.process", async (data) => {
      const id = String(data.ingestItemId);
      const input = await ctx.ingest.items.getById(id);
      const run = await jobs.getJob(executionScope.getStore()!.runId);
      if (!input || input.dispatchKey !== run?.operationKey)
        throw new TaskFailure("blocked");
      try {
        await ctx.ingest.getPipeline().process(id);
      } catch (e) {
        process.send?.({
          event: "pipeline-error",
          id: run!.id,
          message: e instanceof Error ? e.message : "unknown",
        });
        throw e;
      }
      const item = await ctx.ingest.items.getById(id);
      if (
        item?.terminalState === "unsupported" ||
        item?.terminalState === "failed"
      )
        throw new TaskFailure("permanent");
      if (item?.executionState === "waiting" && !item.terminalState) {
        await pause("group-member-waiting");
        return;
      }
      if (
        item?.terminalState === "needs_attention" ||
        item?.status !== "completed"
      )
        throw new TaskFailure("blocked");
    });
    await jobs.execution.register("ingest.cleanup", async (data) => {
      try {
        await ctx.ingest.getPipeline().cleanup(String(data.ingestItemId));
      } catch (error) {
        process.send?.({
          event: "pipeline-error",
          id: executionScope.getStore()!.runId,
          message: error instanceof Error ? error.message : "cleanup failed",
        });
        throw error;
      }
    });
    if (process.env.FEYLORE_TEST_RECOVER_INTAKE === "true")
      await recoverIncompleteIngestItems(ctx.ingest.items, (id) =>
        ctx.ingest.enqueueProcess(id),
      );
  }
  await jobs.execution.register(task, async (data, signal) => {
    const execution = executionScope.getStore()!;
    // The parent can expire the lease as soon as it receives "started".
    // Finish the fenced read and install the gate before notifying it.
    const staleGate =
      data.mode === "stale" &&
      (await jobs.getJob(execution.runId))?.attemptCount === 1
        ? new Promise<void>((resolve) => {
            release = resolve;
          })
        : undefined;
    process.send?.({
      event: "started",
      id: execution.runId,
      attempt: execution.attemptId,
    });
    if (staleGate) {
      await staleGate;
      release = undefined;
    }
    if (data.mode === "intake") {
      const ctx = createContext(loadConfig(), db);
      await ctx.ingest.reconcileUpload(
        data.intake as Parameters<typeof ctx.ingest.reconcileUpload>[0],
      );
      return;
    }
    if (data.mode === "watched-intake") {
      await createContext(loadConfig(), db).ingest.reconcileFilesystemFile(
        data.watched as Parameters<
          ReturnType<typeof createContext>["ingest"]["reconcileFilesystemFile"]
        >[0],
      );
      return;
    }
    if (data.mode === "cleanup") {
      await createContext(loadConfig(), db)
        .ingest.getPipeline()
        .cleanup(String(data.itemId));
      return;
    }
    if (data.mode === "pipeline") {
      const ctx = createContext(loadConfig(), db);
      const original = ctx.ingest.capabilities.execute.bind(
        ctx.ingest.capabilities,
      );
      ctx.ingest.capabilities.execute = async (...args) => {
        if (
          args[0].operation === "destination-name" &&
          process.env.FEYLORE_CRASH_WORKER === "true"
        ) {
          process.send?.({ event: "checkpoint", id: execution.runId });
          await delay(60_000);
        }
        return original(...args);
      };
      try {
        await ctx.ingest.getPipeline().process(String(data.itemId));
      } catch (error) {
        process.send?.({
          event: "pipeline-error",
          id: execution.runId,
          message: error instanceof Error ? error.message : "unknown",
        });
        throw error;
      }
      return;
    }
    if (typeof data.itemId === "string") {
      const state = new IngestionStateService(db);
      const recovered = await state.recover(data.itemId);
      if (!recovered.attempts.some((row) => row.outcome === "completed")) {
        const attempt = await state.startAttempt(
          data.itemId,
          "extraction",
          "opf",
          {
            id: "test.opf",
            version: "1",
            contractVersion: "1",
            configurationVersion: "1",
          },
        );
        await state.checkpoint(attempt, "completed", {
          title: "Survives termination",
        });
      }
      process.send?.({ event: "checkpoint", id: execution.runId });
    }
    if (data.mode === "hold") {
      while (!signal.aborted && !release) {
        await new Promise<void>((resolve) => {
          release = resolve;
          signal.addEventListener("abort", resolve.bind(undefined, undefined), {
            once: true,
          });
        });
      }
      release = undefined;
    }
    if (data.mode === "crash" && process.env.FEYLORE_CRASH_WORKER === "true") {
      await delay(60_000);
    }
    // Deliberately try the database write even after cancellation.
    try {
      await db.transaction(async (tx) => {
        await tx.insert(systemSettings).values({
          key: execution.runId,
          value: { attempt: execution.attemptId },
        });
      });
    } catch (error) {
      process.send?.({ event: "write-rejected", id: execution.runId });
      throw error;
    }
  });
  process.send?.({ event: "ready" });
}

if (process.env.FEYLORE_EXECUTION_CHILD === "1") {
  worker().catch(() => process.exit(1));
}
