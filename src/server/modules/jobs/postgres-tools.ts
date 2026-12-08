import { spawnSync } from "node:child_process";
let cached:
  | { available: boolean; reason: string | null; version: string | null }
  | undefined;
export function postgresBackupTools() {
  if (cached) return cached;
  if (process.platform !== "linux")
    return (cached = {
      available: false,
      reason: "postgres_backup_requires_linux",
      version: null,
    });
  const versions = ["pg_dump", "pg_restore"].map((tool) =>
    spawnSync(tool, ["--version"], {
      encoding: "utf8",
      timeout: 2000,
      windowsHide: true,
      maxBuffer: 1024,
      stdio: ["ignore", "pipe", "ignore"],
    }),
  );
  const available = versions.every(
    (v) => v.status === 0 && /PostgreSQL\) 16\./.test(v.stdout ?? ""),
  );
  return (cached = {
    available,
    reason: available ? null : "postgresql_16_tools_unavailable",
    version: available ? versions[0].stdout.trim() : null,
  });
}
