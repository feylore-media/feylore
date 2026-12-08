import type { TaskRegistry } from "./registry.js";
import { maintenanceScopeSchema } from "../../../shared/maintenance.js";
import { PERMISSIONS } from "../../../shared/permissions.js";
import { postgresBackupTools } from "./postgres-tools.js";
export const MAINTENANCE_TASKS = [
  "maintenance.staging",
  "maintenance.filesystem",
  "maintenance.integrity",
  "maintenance.cleanup",
  "maintenance.artwork",
  "maintenance.metadata",
  "maintenance.aliases",
  "maintenance.dataset-local",
  "maintenance.search",
  "maintenance.library",
  "maintenance.duplicates",
  "maintenance.statistics",
  "maintenance.users",
  "maintenance.clubs",
  "maintenance.system",
  "maintenance.retention",
  "maintenance.backup",
  "maintenance.backup-verify",
] as const;
/** Only expose scope fields that the owning operation actually honors. */
export function maintenanceTaskInput(key: string) {
  switch (key) {
    case "maintenance.filesystem":
    case "maintenance.integrity":
      return maintenanceScopeSchema.pick({ storageId: true, full: true });
    case "maintenance.search":
      return maintenanceScopeSchema.pick({ entityType: true, full: true });
    case "maintenance.metadata":
      return maintenanceScopeSchema.pick({
        provider: true,
        dataset: true,
        entityType: true,
      });
    case "maintenance.aliases":
      return maintenanceScopeSchema.pick({ entityType: true });
    case "maintenance.users":
    case "maintenance.statistics":
      return maintenanceScopeSchema.pick({ userId: true });
    default:
      return maintenanceScopeSchema.pick({});
  }
}
export function registerMaintenanceTasks(registry: TaskRegistry) {
  for (const key of MAINTENANCE_TASKS) {
    const tools = key.startsWith("maintenance.backup")
      ? postgresBackupTools()
      : undefined;
    registry.register({
      key,
      owner: key.split(".")[1],
      version: 1,
      queue: key,
      input: maintenanceTaskInput(key),
      manualPermission: PERMISSIONS.SYSTEM_SETTINGS_WRITE,
      available: tools?.available ?? true,
      unavailableReason: tools?.reason ?? undefined,
      triggers: ["manual", "event", "cron", "interval"],
      unattended: true,
      overlapScope: [
        "maintenance.filesystem",
        "maintenance.integrity",
        "maintenance.artwork",
      ].includes(key)
        ? "input"
        : "instance",
      resource: key.startsWith("maintenance.backup")
        ? "database-backup"
        : "maintenance",
      concurrency: key.startsWith("maintenance.backup") ? 1 : 2,
      priority: "maintenance",
      cancellation: "cooperative",
      maxAttempts: 3,
    });
  }
}
