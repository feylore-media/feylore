import { statfs } from "node:fs/promises";
import os from "node:os";
import type pg from "pg";
import type { ResourcePolicy } from "../../../shared/resource-policy.js";

/** Admission complements domain-owned reservations and checks at actual output writes. */
export async function temporaryAdmission(
  client: pg.PoolClient,
  policy: ResourcePolicy,
) {
  const used = await client.query(
    "SELECT coalesce(sum(size),0)::text bytes FROM ingestion_artifacts WHERE owner='temporary' AND lifecycle<>'retired'",
  );
  if (Number(used.rows[0].bytes) >= policy.temporaryStorage.maxBytes)
    return "temporary_storage_budget";
  try {
    const space = await statfs(os.tmpdir());
    if (space.bavail * space.bsize < policy.temporaryStorage.minimumFreeBytes)
      return "temporary_free_space";
  } catch {
    return "temporary_storage_unavailable";
  }
  return null;
}
