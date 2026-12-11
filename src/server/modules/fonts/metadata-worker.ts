/**
 * Font metadata extraction — pool coordinator.
 *
 * Spawns worker_threads with tight resourceLimits and a wall-clock timeout.
 * Global semaphore limits concurrency to 2 simultaneous extractions.
 */

import { Worker } from "node:worker_threads";
import { fileURLToPath } from "node:url";
import path from "node:path";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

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

export interface FontMetadataResult {
  familyName: string;
  fullName: string;
  postscriptName: string | null;
  weightMin: number;
  weightMax: number;
  style: "normal" | "italic" | "oblique";
  stretch: number;
  isVariable: boolean;
  axes: Record<string, unknown> | null;
}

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
    return await runWorker(data);
  } finally {
    release();
  }
}

function runWorker(data: Buffer): Promise<FontMetadataResult> {
  return new Promise<FontMetadataResult>((resolve, reject) => {
    const workerPath = path.join(__dirname, "metadata-extract.js");

    const worker = new Worker(workerPath, {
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

    worker.on("message", (msg: { result?: FontMetadataResult; error?: string }) => {
      clearTimeout(timer);
      if (msg.error) {
        reject(new Error(`Font metadata extraction failed: ${msg.error}`));
      } else if (msg.result) {
        resolve(msg.result);
      } else {
        reject(new Error("Font metadata extraction returned empty result"));
      }
      worker.terminate().catch(() => {});
    });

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
