import fs from "node:fs/promises";
import {
  DEFAULT_RESOURCE_POLICY,
  RESOURCE_POLICY_KEY,
  resourcePolicySchema,
} from "../../../shared/resource-policy.js";
import { createReadStream } from "node:fs";
import { createInflateRaw, crc32 } from "node:zlib";
import { createHash, randomUUID } from "node:crypto";
import path from "node:path";
import { DOMParser } from "@xmldom/xmldom";
import type { AppConfig } from "../../config.js";
import type { Database } from "../../db/client.js";
import { normalizeRelativePath } from "../../security/paths.js";
import { StorageAdapter } from "../storage/adapter.js";
import { executionScope } from "../../db/execution-fence.js";
import { ForbiddenError } from "../../../shared/errors.js";
import { ArchiveSafetyError } from "./archive-errors.js";
export { ArchiveSafetyError } from "./archive-errors.js";
import { inspectNativeArchive, nativeArchiveChunks } from "./archive-reader.js";

export interface ArchiveEntry {
  // ZIP uses byte ranges/method below; native entries dispatch by reader.
  name: string;
  size: number;
  compressed: number;
  offset: number;
  crc: number;
  method: number;
  reader?: "rar" | "7z";
  readerVersion?: string;
}
export type ArchiveLimits = Pick<
  AppConfig,
  | "INGEST_ARCHIVE_MAX_BYTES"
  | "INGEST_ARCHIVE_MAX_ENTRIES"
  | "INGEST_ARCHIVE_MAX_DEPTH"
  | "INGEST_ARCHIVE_MAX_EXPANDED_BYTES"
  | "INGEST_TEMP_MAX_BYTES"
>;
const unsafe = (message: string): never => {
  throw new ArchiveSafetyError(message);
};

// Inspect bounded native entries or the ZIP central directory before output.
// Built-in ZIP rejects ZIP64; encryption, links and recursive transport are rejected.
export async function inspectArchive(
  file: string,
  config: ArchiveLimits,
  options: {
    publicationMembers?: boolean;
    format?: "rar" | "7z";
    signal?: AbortSignal;
  } = {},
): Promise<ArchiveEntry[]> {
  if (options.format)
    return validateNativeEntries(
      await inspectNativeArchive(
        file,
        options.format,
        config,
        options.signal ?? new AbortController().signal,
      ),
      config,
      options.publicationMembers,
    );
  const handle = await fs.open(file, "r");
  try {
    const stat = await handle.stat();
    if (stat.size > config.INGEST_ARCHIVE_MAX_BYTES || stat.size < 22)
      unsafe("Archive size limit");
    const signature = Buffer.alloc(4);
    await handle.read(signature, 0, 4, 0);
    if (signature.readUInt32LE() !== 0x04034b50)
      unsafe("Invalid archive signature");
    const tail = Buffer.alloc(Math.min(stat.size, 65557));
    await handle.read(tail, 0, tail.length, stat.size - tail.length);
    let eocd = -1;
    for (let i = tail.length - 22; i >= 0; i--)
      if (
        tail.readUInt32LE(i) === 0x06054b50 &&
        i + 22 + tail.readUInt16LE(i + 20) === tail.length
      ) {
        eocd = i;
        break;
      }
    if (eocd < 0) unsafe("Invalid ZIP directory");
    const count = tail.readUInt16LE(eocd + 10),
      length = tail.readUInt32LE(eocd + 12),
      offset = tail.readUInt32LE(eocd + 16);
    if (
      tail.readUInt16LE(eocd + 4) ||
      tail.readUInt16LE(eocd + 6) ||
      tail.readUInt16LE(eocd + 8) !== count ||
      count === 65535 ||
      length === 0xffffffff ||
      offset === 0xffffffff
    )
      unsafe("Unsupported ZIP layout");
    if (
      count > config.INGEST_ARCHIVE_MAX_ENTRIES ||
      length > config.INGEST_ARCHIVE_MAX_ENTRIES * 4096 ||
      offset + length !== stat.size - tail.length + eocd
    )
      unsafe("Archive directory limit");
    const directory = Buffer.alloc(length);
    await handle.read(directory, 0, length, offset);
    const entries: ArchiveEntry[] = [],
      names = new Set<string>();
    let cursor = 0,
      total = 0;
    for (let n = 0; n < count; n++) {
      if (cursor + 46 > length || directory.readUInt32LE(cursor) !== 0x02014b50)
        unsafe("Invalid ZIP entry");
      const flags = directory.readUInt16LE(cursor + 8),
        method = directory.readUInt16LE(cursor + 10),
        compressed = directory.readUInt32LE(cursor + 20),
        size = directory.readUInt32LE(cursor + 24),
        nl = directory.readUInt16LE(cursor + 28),
        el = directory.readUInt16LE(cursor + 30),
        cl = directory.readUInt16LE(cursor + 32),
        mode = directory.readUInt32LE(cursor + 38) >>> 16,
        local = directory.readUInt32LE(cursor + 42);
      if (
        cursor + 46 + nl + el + cl > length ||
        nl > 2048 ||
        flags & ~0x808 ||
        ![0, 8].includes(method) ||
        [size, compressed, local].includes(0xffffffff)
      )
        unsafe("Unsupported ZIP entry");
      const name = directory
        .subarray(cursor + 46, cursor + 46 + nl)
        .toString("utf8");
      if (
        /[<>"|?*]/.test(name) ||
        /%(?:2e|2f|5c|00)/i.test(name) ||
        name
          .split("/")
          .filter(Boolean)
          .some(
            (p) =>
              /[. ]$/.test(p) ||
              /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(p),
          )
      )
        unsafe("Unsafe platform archive path");
      if (
        !name ||
        name.includes("\\") ||
        name.includes("\0") ||
        name.includes(":") ||
        name.startsWith("/") ||
        name.split("/").some((p) => p === ".." || p === ".") ||
        name.split("/").length > config.INGEST_ARCHIVE_MAX_DEPTH
      )
        unsafe("Unsafe archive path");
      normalizeRelativePath(name.replace(/\/$/, ""));
      const key = name.normalize("NFC").toLowerCase();
      if (names.has(key)) unsafe("Aliased archive entries");
      names.add(key);
      const kind = mode & 0xf000;
      if (kind && kind !== 0x8000 && kind !== 0x4000)
        unsafe("Unsafe archive link");
      if (
        /\.(zip|epub|cbz|cbr|cb7|rar|7z|tar|gz|bz2|xz)$/i.test(name) &&
        !(options.publicationMembers && /\.(epub|cbz|cbr|cb7)$/i.test(name))
      )
        unsafe("Nested archives are not permitted");
      total += size;
      if (
        total > config.INGEST_ARCHIVE_MAX_EXPANDED_BYTES ||
        size > config.INGEST_TEMP_MAX_BYTES
      )
        unsafe("Archive expansion limit");
      const header = Buffer.alloc(30);
      await handle.read(header, 0, 30, local);
      if (
        header.readUInt32LE(0) !== 0x04034b50 ||
        header.readUInt16LE(8) !== method ||
        header.readUInt16LE(6) !== flags
      )
        unsafe("Invalid local header");
      const localName = Buffer.alloc(header.readUInt16LE(26));
      await handle.read(localName, 0, localName.length, local + 30);
      if (localName.toString("utf8") !== name)
        unsafe("Conflicting archive paths");
      const data = local + 30 + localName.length + header.readUInt16LE(28);
      if (data + compressed > offset) unsafe("Invalid archive range");
      if (!name.endsWith("/"))
        entries.push({
          name,
          size,
          compressed,
          offset: data,
          crc: directory.readUInt32LE(cursor + 16),
          method,
        });
      cursor += 46 + nl + el + cl;
    }
    if (cursor !== length) unsafe("Invalid directory length");
    const files = new Set(
      entries.map((e) => e.name.normalize("NFC").toLowerCase()),
    );
    for (const entry of entries) {
      const parts = entry.name.normalize("NFC").toLowerCase().split("/");
      parts.pop();
      while (parts.length) {
        if (files.has(parts.join("/"))) unsafe("Conflicting archive hierarchy");
        parts.pop();
      }
    }
    return entries;
  } finally {
    await handle.close();
  }
}
function validateNativeEntries(
  entries: ArchiveEntry[],
  config: ArchiveLimits,
  publicationMembers = false,
) {
  const names = new Set<string>(),
    files = new Set<string>();
  let expanded = 0;
  for (const entry of entries) {
    const name = entry.name,
      canonical = name.replace(/\/$/, "");
    if (
      !name ||
      name.startsWith("@") ||
      /[\\:<>"|?*]/.test(name) ||
      [...name].some((c) => c.charCodeAt(0) < 32 || c.charCodeAt(0) === 127) ||
      /%(?:2e|2f|5c|00)/i.test(name) ||
      name.startsWith("/") ||
      canonical
        .split("/")
        .some(
          (p) =>
            !p ||
            p === "." ||
            p === ".." ||
            /[. ]$/.test(p) ||
            /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(p),
        ) ||
      canonical.split("/").length > config.INGEST_ARCHIVE_MAX_DEPTH
    )
      unsafe("Unsafe archive path");
    normalizeRelativePath(canonical);
    const key = canonical.normalize("NFC").toLowerCase();
    if (names.has(key)) unsafe("Aliased archive entries");
    names.add(key);
    if (!name.endsWith("/")) files.add(key);
    if (
      /\.(zip|rar|7z|tar|gz|bz2|xz|epub|cbz|cbr|cb7)$/i.test(canonical) &&
      !(publicationMembers && /\.(epub|cbz|cbr|cb7)$/i.test(canonical))
    )
      unsafe("Nested archives are not permitted");
    expanded += entry.size;
    if (
      !Number.isSafeInteger(expanded) ||
      expanded > config.INGEST_ARCHIVE_MAX_EXPANDED_BYTES ||
      entry.size > config.INGEST_TEMP_MAX_BYTES
    )
      unsafe("Archive expansion limit");
  }
  for (const name of names) {
    const parts = name.split("/");
    parts.pop();
    while (parts.length) {
      if (files.has(parts.join("/"))) unsafe("Conflicting archive hierarchy");
      parts.pop();
    }
  }
  return entries.filter((e) => !e.name.endsWith("/"));
}
async function* chunks(file: string, entry: ArchiveEntry, signal: AbortSignal) {
  if (entry.reader) {
    let size = 0,
      crc = 0;
    for await (const data of nativeArchiveChunks(file, entry, signal)) {
      size += data.length;
      crc = crc32(data, crc);
      yield data;
    }
    if (size !== entry.size || crc !== entry.crc)
      unsafe("Archive integrity failed");
    return;
  }
  if (!entry.compressed) {
    if (entry.size || entry.crc)
      unsafe("Missing compressed data or invalid CRC");
    return;
  }
  const input = createReadStream(file, {
    start: entry.offset,
    end: entry.offset + entry.compressed - 1,
    signal,
  });
  const output = entry.method === 8 ? input.pipe(createInflateRaw()) : input;
  if (output !== input) input.on("error", (error) => output.destroy(error));
  let size = 0,
    crc = 0;
  try {
    for await (const data of output) {
      signal.throwIfAborted();
      size += data.length;
      if (size > entry.size) unsafe("Archive expanded beyond declared size");
      crc = crc32(data, crc);
      yield data as Buffer;
    }
    if (size !== entry.size || crc !== entry.crc)
      unsafe("Archive integrity failed");
  } catch (error) {
    if (
      ["Z_DATA_ERROR", "Z_BUF_ERROR"].includes(
        (error as NodeJS.ErrnoException).code ?? "",
      )
    )
      throw new ArchiveSafetyError("Invalid compressed archive");
    throw error;
  } finally {
    input.destroy();
    output.destroy();
  }
}
export async function readArchiveEntry(
  file: string,
  entry: ArchiveEntry,
  max = 8 * 1024 * 1024,
  signal = new AbortController().signal,
) {
  if (entry.size > max) unsafe("Archive document size limit");
  const buffers: Buffer[] = [];
  for await (const data of chunks(file, entry, signal)) buffers.push(data);
  return Buffer.concat(buffers).toString("utf8");
}

/** Verify bounded expansion and CRC without materializing an archive entry. */
export async function hashArchiveEntry(
  file: string,
  entry: ArchiveEntry,
  signal: AbortSignal,
) {
  const hash = createHash("sha256");
  for await (const data of chunks(file, entry, signal)) hash.update(data);
  return hash.digest("hex");
}

export async function verifyArchiveEntries(
  file: string,
  entries: ArchiveEntry[],
  signal: AbortSignal,
) {
  for (const entry of entries) {
    for await (const data of chunks(file, entry, signal)) {
      // Consume the bounded stream. No extracted files or unbounded buffers.
      signal.throwIfAborted();
      void data;
    }
  }
}
function same(
  a: Record<string, unknown>,
  b: { ino: number; dev: number; birthtimeMs: number },
) {
  return (
    a.ino === String(b.ino) &&
    a.dev === String(b.dev) &&
    a.birthtimeMs === b.birthtimeMs
  );
}

// Every file is reserved before creation. Only a checkpointed inode can be
// removed on recovery; an unconfirmed creation remains available for review.
export class IngestArchiveService {
  constructor(
    private readonly db: Database,
    private readonly config: AppConfig,
  ) {}
  async reclaimAbandoned(limit = 128, after = "") {
    const candidates = await this.db.$client.query(
      `SELECT DISTINCT a.item_id FROM ingestion_artifacts a JOIN ingest_items i ON i.id=a.item_id
      WHERE a.artifact_key LIKE 'extract:%' AND a.owner='temporary' AND a.lifecycle<>'retired'
      AND i.execution_state='settled' AND i.status='completed' AND a.item_id::text>$2
      AND NOT EXISTS(SELECT 1 FROM job_runs j WHERE j.correlation_id=i.id AND j.status IN ('queued','running'))
      ORDER BY a.item_id LIMIT $1`,
      [limit, after],
    );
    let retired = 0,
      review = 0;
    for (const item of candidates.rows) {
      const lock = await this.db.$client.connect();
      try {
        const acquired = (
          await lock.query(
            "SELECT pg_try_advisory_lock(hashtextextended($1,87)) acquired",
            [`archive:${item.item_id}`],
          )
        ).rows[0].acquired;
        if (!acquired) continue;
        const active = await lock.query(
          "SELECT 1 FROM job_runs WHERE correlation_id=$1 AND status IN ('queued','running') LIMIT 1",
          [item.item_id],
        );
        if (active.rowCount) continue;
        const before = await lock.query(
          "SELECT id FROM ingestion_artifacts WHERE item_id=$1 AND artifact_key LIKE 'extract:%' AND lifecycle<>'retired'",
          [item.item_id],
        );
        await this.cleanup(item.item_id);
        const after = await lock.query(
          "SELECT count(*)::int n FROM ingestion_artifacts WHERE id=ANY($1::uuid[]) AND lifecycle<>'retired'",
          [before.rows.map((r) => r.id)],
        );
        retired += before.rows.length - after.rows[0].n;
        review += after.rows[0].n;
      } finally {
        await lock
          .query("SELECT pg_advisory_unlock(hashtextextended($1,87))", [
            `archive:${item.item_id}`,
          ])
          .catch(() => {});
        lock.release();
      }
    }
    return {
      examined: candidates.rows.length,
      retired,
      review,
      nextCursor:
        candidates.rows.length === limit
          ? (candidates.rows.at(-1).item_id as string)
          : null,
    };
  }
  async cleanup(itemId: string) {
    // Unpublished derived sources survive failure, pause and cancellation.
    if (
      (
        await this.db.$client.query(
          "SELECT 1 FROM ingest_items WHERE parent_item_id=$1 AND (publication_state<>'published' OR status<>'completed') LIMIT 1",
          [itemId],
        )
      ).rowCount
    )
      return;
    const rows = await this.db.$client.query(
      "SELECT * FROM ingestion_artifacts WHERE item_id=$1 AND artifact_key LIKE 'extract:%' AND owner='temporary' AND lifecycle <> 'retired' ORDER BY length(relative_path) DESC",
      [itemId],
    );
    for (const artifact of rows.rows) {
      // Canonical resources, transfer sources and retained originals override temporary ownership.
      if (
        (
          await this.db.$client.query(
            `SELECT 1 FROM files WHERE storage_location_id=$1 AND relative_path=$2
        UNION ALL SELECT 1 FROM ingestion_publication_intents WHERE artifact_id=$3 AND state<>'indexed'
        UNION ALL SELECT 1 FROM ingestion_transfer_intents WHERE source_artifact_id=$3 AND state<>'settled'
        UNION ALL SELECT 1 FROM ingest_items WHERE source_artifact_id=$3 AND (publication_state<>'published' OR status<>'completed') LIMIT 1`,
            [artifact.storage_id, artifact.relative_path, artifact.id],
          )
        ).rowCount
      )
        continue;
      const loc = (
        await this.db.$client.query(
          "SELECT * FROM storage_locations WHERE id=$1",
          [artifact.storage_id],
        )
      ).rows[0];
      if (
        loc?.kind !== "managed" ||
        !loc.operations.write ||
        !loc.operations.delete
      )
        throw new Error("Extraction cleanup permission revoked");
      const adapter = new StorageAdapter({
        id: loc.id,
        name: loc.name,
        kind: loc.kind,
        rootPath: loc.root_path,
      });
      const full = await adapter.resolve(artifact.relative_path);
      let stat;
      try {
        stat = await fs.lstat(full);
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e;
      }
      if (stat) {
        if (!same(artifact.evidence, stat)) {
          await this.db.$client.query(
            "UPDATE ingestion_artifacts SET lifecycle='retained',evidence=evidence||$2::jsonb WHERE id=$1",
            [artifact.id, { review: "unconfirmed_extraction_ownership" }],
          );
          continue;
        }
        await this.db.$client.query("SELECT id FROM ingest_items WHERE id=$1", [
          itemId,
        ]);
        executionScope.getStore()!.controller.signal.throwIfAborted();
        if (stat.isDirectory()) {
          try {
            await fs.rmdir(full);
          } catch (e) {
            if ((e as NodeJS.ErrnoException).code === "ENOTEMPTY") {
              await this.db.$client.query(
                "UPDATE ingestion_artifacts SET lifecycle='retained',evidence=evidence||$2::jsonb WHERE id=$1",
                [artifact.id, { review: "unconfirmed_extraction_children" }],
              );
              continue;
            }
            throw e;
          }
        } else await fs.unlink(full);
      }
      await this.db.$client.query(
        "UPDATE ingestion_artifacts SET lifecycle='retired' WHERE id=$1",
        [artifact.id],
      );
    }
  }
  async extract(...args: Parameters<IngestArchiveService["extractOwned"]>) {
    const lock = await this.db.$client.connect();
    try {
      await lock.query("SELECT pg_advisory_lock(hashtextextended($1,87))", [
        `archive:${args[0]}`,
      ]);
      return await this.extractOwned(...args);
    } finally {
      await lock
        .query("SELECT pg_advisory_unlock(hashtextextended($1,87))", [
          `archive:${args[0]}`,
        ])
        .catch(() => {});
      lock.release();
    }
  }
  private async extractOwned(
    itemId: string,
    source: string,
    staging: StorageAdapter,
    storageId: string,
    entries: ArchiveEntry[],
    publication = true,
  ) {
    const execution = executionScope.getStore();
    if (!execution) throw new Error("Extraction requires execution ownership");
    const checkStorage = async () => {
      const location = (
        await this.db.$client.query(
          "SELECT * FROM storage_locations WHERE id=$1",
          [storageId],
        )
      ).rows[0];
      if (location?.kind !== "managed" || !location.operations.write)
        throw new ForbiddenError(
          "Managed extraction storage permission revoked",
        );
      const live = new StorageAdapter({
        id: storageId,
        name: location.name,
        kind: location.kind,
        rootPath: location.root_path,
      });
      if ((await live.resolve("")) !== (await staging.resolve("")))
        throw new ForbiddenError("Extraction storage root changed");
    };
    await checkStorage();
    const names = new Set<string>();
    const sourceSize = (await fs.stat(source)).size;
    for (const e of entries) {
      if (
        !e.name ||
        e.name.includes("\\") ||
        e.name.includes(":") ||
        e.name.includes("\0") ||
        e.name.split("/").some((p) => !p || p === "." || p === "..")
      )
        unsafe("Unsafe extraction member path");
      normalizeRelativePath(e.name);
      const key = e.name.normalize("NFC").toLowerCase();
      if (names.has(key)) unsafe("Aliased extraction member");
      names.add(key);
      if (
        ![e.offset, e.size, e.compressed, e.crc].every(
          (n) => Number.isSafeInteger(n) && n >= 0,
        ) ||
        e.crc > 0xffffffff ||
        ![0, 8].includes(e.method) ||
        (e.reader !== undefined && !["rar", "7z"].includes(e.reader)) ||
        (!e.reader && e.offset + e.compressed > sourceSize)
      )
        unsafe("Invalid extraction member range");
    }
    // A resumed validation checkpoint cannot bypass tighter live safety limits.
    if (
      entries.length > this.config.INGEST_ARCHIVE_MAX_ENTRIES ||
      entries.reduce((sum, e) => sum + e.size, 0) >
        this.config.INGEST_ARCHIVE_MAX_EXPANDED_BYTES ||
      entries.some(
        (e) => e.name.split("/").length > this.config.INGEST_ARCHIVE_MAX_DEPTH,
      ) ||
      (await fs.stat(source)).size > this.config.INGEST_ARCHIVE_MAX_BYTES
    )
      unsafe("Live archive safety limit");
    const producer = (
      await this.db.$client.query(
        "SELECT id FROM ingestion_stage_attempts WHERE item_id=$1 AND stage='extraction' AND outcome='running' AND execution_id=$2",
        [itemId, execution.attemptId],
      )
    ).rows[0]?.id;
    if (!producer) throw new Error("Active extraction attempt required");
    await this.cleanup(itemId);
    const directory = `.ingest-extract/${itemId}-${randomUUID()}`;
    const reservation = await this.db.$client.connect();
    const total = entries.reduce((n, e) => n + e.size, 0);
    try {
      await reservation.query("BEGIN");
      await reservation.query("SELECT pg_advisory_xact_lock(1178949965)");
      const used = Number(
        (
          await reservation.query(
            "SELECT coalesce(sum(size),0) bytes FROM ingestion_artifacts WHERE ((artifact_key LIKE 'extract:%' AND relative_path ~ '^\\.ingest-extract/[^/]+$') OR artifact_key LIKE 'alignment:workspace:%' OR artifact_key LIKE 'conversion:workspace:%') AND lifecycle <> 'retired' AND owner='temporary'",
          )
        ).rows[0].bytes,
      );
      const resources = resourcePolicySchema.parse(
        (
          await reservation.query(
            "SELECT value FROM system_settings WHERE key=$1",
            [RESOURCE_POLICY_KEY],
          )
        ).rows[0]?.value ?? DEFAULT_RESOURCE_POLICY,
      );
      if (
        used + total >
        Math.min(
          this.config.INGEST_TEMP_MAX_BYTES,
          resources.temporaryStorage.maxBytes,
        )
      )
        unsafe("Temporary storage quota exceeded");
      const disk = await fs.statfs(await staging.resolve(""));
      if (
        disk.bavail * disk.bsize <
        total + resources.temporaryStorage.minimumFreeBytes
      )
        unsafe("Temporary free space threshold exceeded");
      await reservation.query(
        "INSERT INTO ingestion_artifacts(id,item_id,artifact_key,owner,lifecycle,storage_id,relative_path,size,evidence) VALUES($1,$2,$3,'temporary','prepared',$4,$5,$6,'{}')",
        [
          randomUUID(),
          itemId,
          "extract:" + directory,
          storageId,
          directory,
          total,
        ],
      );
      await reservation.query("COMMIT");
    } catch (e) {
      await reservation.query("ROLLBACK");
      throw e;
    } finally {
      reservation.release();
    }
    const root = await staging.resolve(directory);
    await this.db.$client.query(
      "UPDATE ingestion_artifacts SET producer_attempt_id=$3 WHERE item_id=$1 AND artifact_key=$2",
      [itemId, "extract:" + directory, producer],
    );
    await checkStorage();
    await fs.mkdir(root, { recursive: true });
    const rootstat = await fs.lstat(root);
    await this.db.$client.query(
      "UPDATE ingestion_artifacts SET evidence=$3 WHERE item_id=$1 AND artifact_key=$2",
      [
        itemId,
        "extract:" + directory,
        {
          ino: String(rootstat.ino),
          dev: String(rootstat.dev),
          birthtimeMs: rootstat.birthtimeMs,
        },
      ],
    );
    for (const entry of entries) {
      execution.controller.signal.throwIfAborted();
      await checkStorage();
      const relative = path.posix.join(directory, entry.name),
        full = await staging.resolve(relative),
        id = randomUUID();
      await this.db.$client.query(
        "INSERT INTO ingestion_artifacts(id,item_id,artifact_key,owner,lifecycle,storage_id,relative_path,evidence) VALUES($1,$2,$3,'temporary','prepared',$4,$5,'{}')",
        [id, itemId, "extract:" + relative, storageId, relative],
      );
      await this.db.$client.query(
        "UPDATE ingestion_artifacts SET producer_attempt_id=$2 WHERE id=$1",
        [id, producer],
      );
      const parents = entry.name.split("/").slice(0, -1);
      let parent = directory;
      for (const segment of parents) {
        parent = path.posix.join(parent, segment);
        const key = "extract:" + parent;
        if (
          !(
            await this.db.$client.query(
              "SELECT 1 FROM ingestion_artifacts WHERE item_id=$1 AND artifact_key=$2",
              [itemId, key],
            )
          ).rowCount
        ) {
          await this.db.$client.query(
            "INSERT INTO ingestion_artifacts(id,item_id,artifact_key,owner,lifecycle,storage_id,relative_path,evidence) VALUES($1,$2,$3,'temporary','prepared',$4,$5,'{}')",
            [randomUUID(), itemId, key, storageId, parent],
          );
          await this.db.$client.query(
            "UPDATE ingestion_artifacts SET producer_attempt_id=$3 WHERE item_id=$1 AND artifact_key=$2",
            [itemId, key, producer],
          );
          const parentFull = await staging.resolve(parent);
          await fs.mkdir(parentFull);
          const stat = await fs.lstat(parentFull);
          await this.db.$client.query(
            "UPDATE ingestion_artifacts SET evidence=$3 WHERE item_id=$1 AND artifact_key=$2",
            [
              itemId,
              key,
              {
                ino: String(stat.ino),
                dev: String(stat.dev),
                birthtimeMs: stat.birthtimeMs,
              },
            ],
          );
        }
      }
      const handle = await fs.open(full, "wx");
      try {
        const stat = await handle.stat();
        const evidence = {
          ino: String(stat.ino),
          dev: String(stat.dev),
          birthtimeMs: stat.birthtimeMs,
          archive: {
            reader: entry.reader ?? "zip",
            readerVersion: entry.readerVersion ?? "builtin",
            entry: entry.name,
            crc32: entry.crc,
            verification: "pending",
          },
        };
        await this.db.$client.query(
          "UPDATE ingestion_artifacts SET evidence=$2 WHERE id=$1",
          [id, evidence],
        );
        const hash = createHash("sha256");
        for await (const chunk of chunks(
          source,
          entry,
          execution.controller.signal,
        )) {
          hash.update(chunk);
          await handle.writeFile(chunk);
        }
        await handle.sync();
        await this.db.$client.query(
          "UPDATE ingestion_artifacts SET lifecycle='verified',checksum=$2,size=$3,evidence=jsonb_set(evidence,'{archive,verification}','\"size-crc32-sha256\"'::jsonb) WHERE id=$1",
          [id, hash.digest("hex"), entry.size],
        );
      } finally {
        await handle.close();
      }
    }
    if (!publication)
      return { xml: "", directory: "", artifactDirectory: directory };
    const containerEntry = entries.find(
      (e) => e.name === "META-INF/container.xml",
    );
    if (!containerEntry || containerEntry.size > 8 * 1024 * 1024)
      unsafe("Container document size limit");
    const container = await fs.readFile(
      await staging.resolve(
        path.posix.join(directory, "META-INF/container.xml"),
      ),
      "utf8",
    );
    if (
      container.length > 8 * 1024 * 1024 ||
      /<!DOCTYPE|<!ENTITY/i.test(container)
    )
      unsafe("Unsafe container XML");
    const doc = new DOMParser().parseFromString(container, "text/xml");
    const opf = doc
      .getElementsByTagName("rootfile")[0]
      ?.getAttribute("full-path");
    if (!opf) throw new ArchiveSafetyError("Missing OPF");
    normalizeRelativePath(opf);
    const selected = entries.find((e) => e.name === opf);
    if (!selected || selected.size > 8 * 1024 * 1024)
      unsafe("OPF document limit");
    const xml = await fs.readFile(
      await staging.resolve(path.posix.join(directory, opf)),
      "utf8",
    );
    if (/<!DOCTYPE|<!ENTITY/i.test(xml)) unsafe("Unsafe OPF XML");
    return {
      xml,
      directory: path.posix.dirname(opf) === "." ? "" : path.posix.dirname(opf),
      artifactDirectory: directory,
    };
  }
}
