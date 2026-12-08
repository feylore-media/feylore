/** Only actual overlapping work shares a conflict scope. Unrelated maintenance keeps its slots. */
export function taskConflictScopes(
  key: string,
  payload: Record<string, unknown>,
  backupStorage?: string | null,
  integritySample = false,
) {
  if (key === "maintenance.search") return ["search", "storage:*"];
  if (key === "search.index") return ["search"];
  if (
    ["maintenance.cleanup", "maintenance.artwork"].includes(key) ||
    (key === "maintenance.library" && integritySample)
  )
    return ["storage:*"];
  if (key === "maintenance.retention")
    return backupStorage ? [`storage:${backupStorage}`] : [];
  if (key.startsWith("maintenance.backup"))
    return backupStorage ? [`storage:${backupStorage}`] : ["storage:*"];
  if (
    [
      "maintenance.filesystem",
      "maintenance.integrity",
      "maintenance.cleanup",
      "maintenance.artwork",
    ].includes(key)
  )
    return [
      `storage:${typeof payload.storageId === "string" ? payload.storageId : "*"}`,
    ];
  if (key === "library.scan" && typeof payload.storageLocationId === "string")
    return [`storage:${payload.storageLocationId}`];
  return [];
}
