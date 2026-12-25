import { statfs } from "node:fs/promises";
import os from "node:os";
import type { ResourcePolicy } from "../../../shared/resource-policy.js";

/** Verify host temp filesystem meets minimum free space budget before heavy processing. */
export async function temporaryAdmission(policy: ResourcePolicy) {
  try {
    const space = await statfs(os.tmpdir());
    if (space.bavail * space.bsize < policy.temporaryStorage.minimumFreeBytes) {
      return "temporary_free_space";
    }
  } catch {
    return "temporary_storage_unavailable";
  }
  return null;
}
