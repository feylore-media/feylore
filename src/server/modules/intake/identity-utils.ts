import type pg from "pg";
import { randomUUID } from "node:crypto";
import path from "node:path";
import { createHash } from "node:crypto";
import type { FileService } from "../files/service.js";
import { normalizeRelativePath } from "../../security/paths.js";

export interface IdentityEvidence {
  title: string;
  authors: string[];
  language?: string;
  identifiers?: { value: string; scheme?: string }[];
  album?: string;
  musicbrainzReleaseId?: string;
}

export function normIdentity(value: unknown): string {
  return String(value ?? "")
    .normalize("NFKC")
    .trim()
    .toLowerCase()
    .replace(/\s+/g, " ");
}

export function isbnKey(evidence: IdentityEvidence): string | undefined {
  for (const id of evidence.identifiers ?? []) {
    const declared =
      /^isbn(?:-?(?:10|13))?$/i.test(id.scheme ?? "") ||
      /^urn:isbn:/i.test(id.value);
    if (id.scheme && !declared) continue;
    const value = id.value
      .replace(/^urn:isbn:/i, "")
      .replace(/[\s-]/g, "")
      .toUpperCase();
    if (!/^(\d{13}|\d{9}[\dX])$/.test(value)) continue;
    if (
      value.length === 13 &&
      /^97[89]/.test(value) &&
      [...value].reduce((sum, c, i) => sum + Number(c) * (i % 2 ? 3 : 1), 0) %
        10 ===
        0
    ) {
      return value;
    }
    if (
      value.length === 10 &&
      declared &&
      [...value].reduce(
        (sum, c, i) => sum + (c === "X" ? 10 : Number(c)) * (10 - i),
        0,
      ) %
        11 ===
        0
    ) {
      const base = "978" + value.slice(0, 9);
      const n = [...base].reduce(
        (s, c, i) => s + Number(c) * (i % 2 ? 3 : 1),
        0,
      );
      return base + ((10 - (n % 10)) % 10);
    }
  }
  return undefined;
}

export function identityLockKey(
  owner: string | null,
  evidence: IdentityEvidence,
): string {
  if (
    evidence.musicbrainzReleaseId &&
    /^[0-9a-f-]{36}$/i.test(evidence.musicbrainzReleaseId)
  ) {
    return `${owner}:music-release:${evidence.musicbrainzReleaseId.toLowerCase()}`;
  }
  return `${owner}:${isbnKey(evidence) ?? `${normIdentity(evidence.album ?? evidence.title)}:${evidence.authors.map(normIdentity).sort().join("|")}`}`;
}

export interface FileRecordInput {
  storageLocationId: string;
  relativePath: string;
  size: number;
  checksum: string;
  mediaType?: string | null;
  mtimeMs?: number;
}

/** Upsert a `files` row cleanly within a transaction, returning its fileId. */
export async function upsertFileRow(
  client: pg.PoolClient,
  input: FileRecordInput,
): Promise<string> {
  const existing = await client.query<{ id: string }>(
    `SELECT id FROM files WHERE storage_location_id = $1 AND relative_path = $2`,
    [input.storageLocationId, input.relativePath],
  );
  if (existing.rows[0]) {
    await client.query(
      `UPDATE files
       SET size = $2, checksum = COALESCE($3, checksum), media_type = COALESCE($4, media_type),
           mtime = COALESCE($5, mtime), missing_at = NULL, updated_at = now()
       WHERE id = $1`,
      [
        existing.rows[0].id,
        input.size,
        input.checksum || null,
        input.mediaType ?? null,
        input.mtimeMs ? new Date(input.mtimeMs) : null,
      ],
    );
    return existing.rows[0].id;
  }
  const id = randomUUID();
  await client.query(
    `INSERT INTO files(id, storage_location_id, relative_path, size, media_type, checksum, mtime)
     VALUES($1, $2, $3, $4, $5, $6, $7)`,
    [
      id,
      input.storageLocationId,
      input.relativePath,
      input.size,
      input.mediaType ?? null,
      input.checksum || null,
      input.mtimeMs ? new Date(input.mtimeMs) : null,
    ],
  );
  return id;
}

/** Store an embedded cover image directly into managed storage if the work has no cover and no override. */
export async function attachCoverIfUnprotected(
  client: pg.PoolClient,
  files: FileService,
  input: {
    table:
      | "books"
      | "comics"
      | "audiobooks"
      | "albums"
      | "movies"
      | "tv_episodes"
      | "podcast_episodes";
    subjectType:
      | "book"
      | "comic"
      | "audiobook"
      | "album"
      | "movie"
      | "tv_episode"
      | "podcast_episode";
    workId: string;
    representationId?: string;
    coverBytes?: { buffer: Buffer; mediaType: string };
  },
): Promise<string | null> {
  if (!input.coverBytes || input.coverBytes.buffer.length === 0) return null;
  const row = (
    await client.query<{ cover_file_id: string | null }>(
      `SELECT cover_file_id FROM ${input.table} WHERE id = $1`,
      [input.workId],
    )
  ).rows[0];
  if (!row || row.cover_file_id) return row?.cover_file_id ?? null;

  const overridden = await client.query(
    `SELECT 1 FROM field_overrides
     WHERE subject_type = $1 AND subject_id = $2
       AND field IN ('coverFileId', 'cover_file_id', 'cover')
     LIMIT 1`,
    [input.subjectType, input.workId],
  );
  if (overridden.rowCount) return null;

  const managedLocationId = await files.getManagedStorageLocationId();
  if (!managedLocationId) return null;

  const checksum = createHash("sha256")
    .update(input.coverBytes.buffer)
    .digest("hex");
  const ext =
    input.coverBytes.mediaType === "image/png"
      ? ".png"
      : input.coverBytes.mediaType === "image/webp"
        ? ".webp"
        : ".jpg";
  const relativePath = normalizeRelativePath(
    path.posix.join("artwork", input.table, input.workId, `${checksum}${ext}`),
  );
  const coverFileId = await files.storeDerivedFile({
    storageLocationId: managedLocationId,
    relativePath,
    data: input.coverBytes.buffer,
    mediaType: input.coverBytes.mediaType,
  });

  await client.query(
    `UPDATE ${input.table} SET cover_file_id = $2, updated_at = now() WHERE id = $1 AND cover_file_id IS NULL`,
    [input.workId, coverFileId],
  );
  if (input.representationId) {
    await client.query(
      `INSERT INTO representation_files(representation_id, file_id, role, sort_order)
       VALUES($1, $2, 'cover', 0)
       ON CONFLICT(representation_id, file_id) DO NOTHING`,
      [input.representationId, coverFileId],
    );
  }
  return coverFileId;
}
