/**
 * Font metadata extraction — pool coordinator.
 *
 * Spawns worker_threads with tight resourceLimits and a wall-clock timeout.
 * Global semaphore limits concurrency to 2 simultaneous extractions.
 *
 * Production (`tsc` emit) uses the compiled worker script. Vitest/tsx source
 * runs fall back to in-process extraction when `metadata-extract.js` is absent.
 */

import { existsSync } from "node:fs";
import { Worker } from "node:worker_threads";
import { fileURLToPath } from "node:url";
import path from "node:path";
import type { FontMetadataResult } from "./metadata-types.js";

export type { FontMetadataResult } from "./metadata-types.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const COMPILED_WORKER_PATH = path.join(__dirname, "metadata-extract.js");

/** Concurrency semaphore — at most MAX_CONCURRENT extractions in flight. */
const MAX_CONCURRENT = 2;
let inFlight = 0;
const waiters: Array<() => void> = [];

function acquire(): Promise<void> {
  if (inFlight < MAX_CONCURRENT) {
    inFlight++;
    return Promise.resolve();
  }
  return new Promise<void>((resolve) => {
    waiters.push(() => {
      inFlight++;
      resolve();
    });
  });
}

function release(): void {
  inFlight--;
  const next = waiters.shift();
  if (next) next();
}

/** Wall-clock timeout for a single extraction (ms). */
const EXTRACTION_TIMEOUT_MS = 5000;

/**
 * Extract font metadata by running fontkit in a sandboxed worker thread.
 *
 * Rejects if the worker crashes, times out, or returns an error.
 */
export async function extractFontMetadata(
  data: Buffer,
): Promise<FontMetadataResult> {
  await acquire();
  try {
    if (existsSync(COMPILED_WORKER_PATH)) {
      return await runWorker(data);
    }
    // Source/test runs: compiled worker is not beside the .ts modules.
    // Dynamic path keeps metadata-extract out of the web/test type graph.
    const extractModulePath = "./metadata-extract.js";
    const extractModule = (await import(extractModulePath)) as {
      extractFontMetadataFromBuffer: (
        buffer: Buffer,
      ) => Promise<FontMetadataResult>;
    };
    return await extractModule.extractFontMetadataFromBuffer(data);
  } finally {
    release();
  }
}

function runWorker(data: Buffer): Promise<FontMetadataResult> {
  return new Promise<FontMetadataResult>((resolve, reject) => {
    const worker = new Worker(COMPILED_WORKER_PATH, {
      workerData: { buffer: data },
      resourceLimits: {
        maxOldGenerationSizeMb: 64,
        maxYoungGenerationSizeMb: 16,
        stackSizeMb: 4,
      },
    });

    const timer = setTimeout(() => {
      worker.terminate().catch(() => {});
      reject(new Error("Font metadata extraction timed out"));
    }, EXTRACTION_TIMEOUT_MS);

    worker.on(
      "message",
      (msg: { result?: FontMetadataResult; error?: string }) => {
        clearTimeout(timer);
        if (msg.error) {
          reject(new Error(`Font metadata extraction failed: ${msg.error}`));
        } else if (msg.result) {
          resolve(msg.result);
        } else {
          reject(new Error("Font metadata extraction returned empty result"));
        }
        worker.terminate().catch(() => {});
      },
    );

    worker.on("error", (err: Error) => {
      clearTimeout(timer);
      reject(new Error(`Font metadata worker error: ${err.message}`));
    });

    worker.on("exit", (code) => {
      clearTimeout(timer);
      if (code !== 0) {
        reject(new Error(`Font metadata worker exited with code ${code}`));
      }
    });
  });
}
