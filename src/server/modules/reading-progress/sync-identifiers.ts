import { createHash } from "node:crypto";
import { and, eq } from "drizzle-orm";
import type { Database } from "../../db/client.js";
import * as schema from "../../db/schema.js";
import { generateId } from "../../security/crypto.js";

/**
 * Matches upstream KOReader `util.partialMD5`:
 * reads 1024-byte chunks at offset 0 and `1024 << (2 * i)` for i = 0..10.
 */
export const KOSYNC_SAMPLE_OFFSETS = [
  0,
  1024,
  4096,
  16384,
  65536,
  262144,
  1048576,
  4194304,
  16777216,
  67108864,
  268435456,
  1073741824,
] as const;

export const KOSYNC_CHUNK_SIZE = 1024;

export async function computeKosyncPartialMd5(
  filePath: string,
  fileSize: number,
): Promise<string> {
  const hash = createHash("md5");
  const fd = await import("node:fs/promises").then((fs) =>
    fs.open(filePath, "r"),
  );
  try {
    for (const offset of KOSYNC_SAMPLE_OFFSETS) {
      if (offset >= fileSize) break;
      const buffer = Buffer.alloc(KOSYNC_CHUNK_SIZE);
      const { bytesRead } = await fd.read(buffer, 0, KOSYNC_CHUNK_SIZE, offset);
      if (bytesRead > 0) {
        hash.update(buffer.subarray(0, bytesRead));
      }
    }
  } finally {
    await fd.close();
  }
  return hash.digest("hex");
}

export async function ensureRepresentationSyncIdentifier(
  db: Database,
  representationId: string,
  scheme: string,
  identifier: string,
) {
  const existing = await db.query.representationSyncIdentifiers.findFirst({
    where: and(
      eq(schema.representationSyncIdentifiers.scheme, scheme),
      eq(schema.representationSyncIdentifiers.identifier, identifier),
    ),
  });
  if (existing && existing.representationId !== representationId) return;

  await db
    .insert(schema.representationSyncIdentifiers)
    .values({
      id: generateId(),
      representationId,
      scheme,
      identifier,
    })
    .onConflictDoNothing();
}
