import { maintenancePolicySchema } from "../../../shared/maintenance.js";
import type pg from "pg";
import type { TaskRegistry } from "./registry.js";
import type { CapabilityDescriptor } from "../../../shared/ingestion-capabilities.js";

export async function taskEligibility(
  pool: Pick<pg.Pool, "query"> | Pick<pg.PoolClient, "query">,
  registry: TaskRegistry,
  key: string,
  payload: Record<string, unknown>,
  capabilities: CapabilityDescriptor[] = [],
  actor?: string | null,
): Promise<string | null> {
  const def = registry.find(key);
  if (!def || def.available === false)
    return def?.unavailableReason ?? "task_unavailable";
  const disabled: string[] =
    (
      await pool.query(
        "SELECT value FROM system_settings WHERE key='plugins.disabled-capabilities.v1'",
      )
    ).rows[0]?.value?.ids ?? [];
  if (def.capability && disabled.includes(def.capability))
    return "capability_disabled";
  if (
    disabled.length &&
    key.startsWith("ingest.") &&
    typeof payload.ingestItemId === "string"
  ) {
    const item = (
      await pool.query("SELECT policy_snapshot FROM ingest_items WHERE id=$1", [
        payload.ingestItemId,
      ])
    ).rows[0];
    const snapshot = JSON.stringify(item?.policy_snapshot ?? {});
    if (disabled.some((id) => snapshot.includes(JSON.stringify(id))))
      return "selected_capability_disabled";
  }
  if (key.startsWith("maintenance.backup") || key === "maintenance.integrity") {
    const policy = maintenancePolicySchema.parse(
      (
        await pool.query(
          "SELECT value FROM system_settings WHERE key='maintenance.policy.v1'",
        )
      ).rows[0]?.value ?? {},
    );
    if (
      key.startsWith("maintenance.backup") &&
      (!policy.backup.enabled || !policy.backup.storageLocationId)
    )
      return "backup_not_configured";
    if (
      key === "maintenance.integrity" &&
      payload.full === true &&
      !policy.integrity.comprehensiveEnabled
    )
      return "comprehensive_integrity_disabled";
  }
  const storageId =
    typeof payload.storageLocationId === "string"
      ? payload.storageLocationId
      : null;
  if (
    storageId &&
    ["library.scan", "library.associate"].includes(key) &&
    (
      await pool.query(
        "SELECT 1 FROM storage_locations WHERE id=$1 AND NOT processing_enabled",
        [storageId],
      )
    ).rowCount
  )
    return "mount_processing_disabled";
  if (key === "metadata.enrichment.cycle") {
    const settings = (
      await pool.query(
        "SELECT value FROM system_settings WHERE key='metadata.enrichment'",
      )
    ).rows[0]?.value;
    if (!settings?.enabled) return "adaptive_disabled";
    if (settings.paused) return "adaptive_paused";
  }
  if (
    def.capability &&
    !capabilities.some((c) => c.id === def.capability && c.available)
  )
    return "capability_unavailable";
  if (
    def.dependencies?.some(
      (d) => !registry.find(d) || registry.get(d).available === false,
    )
  )
    return "dependency_unavailable";
  const rows = await pool.query(
    "SELECT value FROM system_settings WHERE key='modules.enabled'",
  );
  const enabled = rows.rows[0]?.value?.enabled as string[] | undefined;
  const required = [...(def.modules ?? [])];
  if (key.startsWith("ingest.") && typeof payload.ingestItemId === "string") {
    const item = await pool.query(
      "SELECT policy_snapshot->>'module' module FROM ingest_items WHERE id=$1",
      [payload.ingestItemId],
    );
    const module = item.rows[0]?.module;
    if (module)
      required.push(
        ["movies", "tv"].includes(module)
          ? "video"
          : module === "podcasts"
            ? "audiobooks"
            : module === "ttrpg"
              ? "books"
              : module,
      );
  }
  if (key === "search.index")
    required.push(
      payload.entityType === "audiobook" || payload.entityType === "podcast"
        ? "audiobooks"
        : payload.entityType === "album"
          ? "music"
          : payload.entityType === "movie" || payload.entityType === "tv"
            ? "video"
            : "books",
    );
  if (enabled && required.some((m) => !enabled.includes(m)))
    return "module_disabled";
  if (actor) {
    const permission = await pool.query(
      `SELECT u.id FROM users u JOIN user_roles ur ON ur.user_id=u.id JOIN role_permissions rp ON rp.role_id=ur.role_id JOIN permissions p ON p.id=rp.permission_id
      WHERE u.id=$1 AND u.disabled_at IS NULL AND p.key=$2 LIMIT 1`,
      [actor, def.manualPermission ?? "jobs.enqueue"],
    );
    if (!permission.rowCount) return "actor_permission_revoked";
  }
  return null;
}
