import fs from "node:fs/promises";
import { createReadStream, createWriteStream } from "node:fs";
import path from "node:path";
import { pipeline } from "node:stream/promises";
import { Transform } from "node:stream";
import { createGzip } from "node:zlib";
import { createHash } from "node:crypto";
import tar from "tar-stream";
import type { StorageAdapter } from "../storage/adapter.js";

export async function archiveOriginalToTarGz(params: {
  sourceAdapter: StorageAdapter;
  sourceRelativePath: string;
  destAdapter: StorageAdapter;
  destRelativeArchivePath: string;
  signal?: AbortSignal;
  maxBytes?: number;
}): Promise<{ sourceChecksum: string }> {
  params.destAdapter.assertWritable();
  if (params.destAdapter.kind !== "managed")
    throw new Error("Managed archive destination required");
  const source = await params.sourceAdapter.resolve(params.sourceRelativePath);
  const target = await params.destAdapter.resolve(
    params.destRelativeArchivePath.endsWith(".tar.gz")
      ? params.destRelativeArchivePath
      : params.destRelativeArchivePath + ".tar.gz",
  );
  await fs.mkdir(path.dirname(target), { recursive: true });
  const input = await fs.stat(source);
  const max = params.maxBytes ?? 1024 ** 3;
  if (!input.isFile() || input.size > max)
    throw new Error("Archive input limit");
  const output = createWriteStream(target, { flags: "wx" });
  const signal = AbortSignal.any([
    AbortSignal.timeout(300000),
    ...(params.signal ? [params.signal] : []),
  ]);
  const pack = tar.pack();
  const sourceHash = params.sourceAdapter.hashEnabled
    ? createHash("sha256")
    : null;
  const inputEvidence = new Transform({
    transform(chunk, _encoding, callback) {
      sourceHash?.update(chunk);
      callback(null, chunk);
    },
  });
  const entry = pack.entry({
    name: path.basename(source),
    size: input.size,
    type: "file",
  });
  let bytes = 0;
  const limit = new Transform({
    transform(chunk, _encoding, callback) {
      bytes += chunk.length;
      callback(bytes > max ? new Error("Archive output limit") : null, chunk);
    },
  });
  try {
    await Promise.all([
      pipeline(createReadStream(source), inputEvidence, entry, { signal }).then(
        () => pack.finalize(),
      ),
      pipeline(pack, createGzip(), limit, output, { signal }),
    ]);
    const handle = await fs.open(target, "r");
    try {
      await handle.sync();
    } finally {
      await handle.close();
    }
    return { sourceChecksum: sourceHash?.digest("hex") ?? "" };
  } finally {
    pack.destroy();
    entry.destroy();
    output.destroy();
  }
}
