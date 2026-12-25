import { createReadStream } from "node:fs";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { createGunzip } from "node:zlib";
import tar from "tar-stream";
import { readerOutput } from "../media-extraction/archive-reader.js";

/** Bounded lines: readline's unbounded partial-line buffer is inappropriate for dumps. */
export async function* datasetLines(
  chunks: AsyncIterable<Uint8Array>,
  maxBytes: number,
  signal: AbortSignal,
) {
  let pending = Buffer.alloc(0),
    total = 0;
  for await (const value of chunks) {
    signal.throwIfAborted();
    total += value.byteLength;
    if (total > maxBytes)
      throw new Error("Dataset expanded byte limit exceeded");
    pending = Buffer.concat([pending, value]);
    let end: number;
    while ((end = pending.indexOf(10)) >= 0) {
      if (end > 8 * 1024 ** 2) throw new Error("Dataset line exceeds 8 MiB");
      const line = pending.subarray(0, end).toString("utf8").replace(/\r$/, "");
      pending = pending.subarray(end + 1);
      if (line.trim()) yield line;
    }
    if (pending.length > 8 * 1024 ** 2)
      throw new Error("Dataset line exceeds 8 MiB");
  }
  if (pending.length) yield pending.toString("utf8");
}

export async function consumeDataset(
  path: string,
  format: string,
  archiveEntry: string | undefined,
  maxBytes: number,
  signal: AbortSignal,
  consume: (lines: AsyncIterable<string>) => Promise<void>,
) {
  const input = createReadStream(path, { signal });
  if (format === "gzip") {
    const unzip = createGunzip();
    const pumping = pipeline(input, unzip, { signal });
    // Observe rejection immediately while the consumer holds backpressure.
    void pumping.catch(() => {});
    try {
      await consume(datasetLines(unzip, maxBytes, signal));
      await pumping;
    } finally {
      unzip.destroy();
      input.destroy();
      await pumping.catch(() => {});
    }
  } else if (format === "tar.xz") {
    input.destroy();
    const source = Readable.from(
      readerOutput(
        ["x", "-so", "-txz", "--", path],
        signal,
        maxBytes + 1024 ** 2,
        { timeoutMs: 86_400_000 },
      ),
    );
    const extract = tar.extract();
    const pumping = pipeline(source, extract, { signal });
    void pumping.catch(() => {});
    let found = false,
      entries = 0;
    try {
      for await (const entry of extract) {
        const header = entry.header;
        if (
          ++entries > 32 ||
          !["file", "directory"].includes(header.type ?? "file") ||
          header.name.includes("\\") ||
          header.name.startsWith("/") ||
          header.name.split("/").includes("..")
        )
          throw new Error("Unsafe dataset tar entry");
        if (header.name === archiveEntry) {
          if (found || header.type !== "file" || (header.size ?? 0) > maxBytes)
            throw new Error("Invalid dataset payload entry");
          found = true;
          await consume(
            datasetLines(entry as AsyncIterable<Uint8Array>, maxBytes, signal),
          );
        } else {
          if ((header.size ?? 0) > 1024 ** 2)
            throw new Error("Unexpected large dataset companion");
          for await (const chunk of entry) {
            if (!(chunk instanceof Uint8Array))
              throw new Error("Invalid dataset decoder chunk");
            signal.throwIfAborted();
          }
        }
      }
      await pumping;
      if (!found)
        throw new Error(
          "Dataset archive is missing its required payload entry",
        );
    } finally {
      extract.destroy();
      source.destroy();
      await pumping.catch(() => {});
    }
  } else {
    try {
      await consume(datasetLines(input, maxBytes, signal));
    } finally {
      input.destroy();
    }
  }
}
