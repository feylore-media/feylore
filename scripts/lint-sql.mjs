import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { readdir, readFile, writeFile } from "node:fs/promises";
import { spawnSync } from "node:child_process";
import path from "node:path";

const DRIZZLE_DIR = "drizzle";
const BASELINE_PATH = "scripts/sql-lint-baseline.json";

function sha256Normalized(content) {
  const normalized = content.replace(/\r\n/g, "\n");
  return createHash("sha256").update(normalized, "utf8").digest("hex");
}

function runCommand(cmd, args, label) {
  const result = spawnSync(cmd, args, {
    stdio: "inherit",
    shell: process.platform === "win32" && cmd === "pnpm",
  });
  if (result.error) {
    if (result.error.code === "ENOENT") {
      throw new Error(
        `Missing required SQL tool "${cmd}" for ${label}. Install pinned SQL tools with: python -m pip install -r scripts/ci/requirements-sql.txt`,
      );
    }
    throw result.error;
  }
  if (result.status !== 0) {
    throw new Error(`${label} failed with exit code ${result.status}`);
  }
}

function resolvePython() {
  const candidates =
    process.platform === "win32"
      ? [
          ".cache/sql-venv/Scripts/python.exe",
          ".cache/sql-venv/bin/python.exe",
          "python",
          "python3",
        ]
      : [".cache/sql-venv/bin/python", "python3", "python"];
  for (const candidate of candidates) {
    if (candidate.includes("/") && !existsSync(candidate)) continue;
    const probe = spawnSync(candidate, ["--version"], { stdio: "ignore" });
    if (probe.status === 0) return candidate;
  }
  return "python";
}

function resolveBin(name) {
  const candidates =
    process.platform === "win32"
      ? [
          `.cache/sql-venv/Scripts/${name}.exe`,
          `.cache/sql-venv/bin/${name}.exe`,
          `.cache/sql-venv/bin/${name}`,
        ]
      : [`.cache/sql-venv/bin/${name}`];
  for (const candidate of candidates) {
    if (existsSync(candidate)) return candidate;
  }
  return name;
}

async function listMigrationSqlFiles() {
  const entries = await readdir(DRIZZLE_DIR);
  return entries
    .filter((f) => f.endsWith(".sql"))
    .sort()
    .map((f) => path.posix.join(DRIZZLE_DIR, f));
}

async function generateBaseline() {
  const files = await listMigrationSqlFiles();
  const migrations = {};
  for (const file of files) {
    const content = await readFile(file, "utf8");
    migrations[file] = sha256Normalized(content);
  }
  const payload = {
    description:
      "SHA-256 baseline of historical Drizzle PostgreSQL migrations. Historical migrations must not be reformatted or altered after commit; new migrations not listed here are strictly linted by SQLFluff and Squawk.",
    migrations,
  };
  await writeFile(
    BASELINE_PATH,
    JSON.stringify(payload, null, 2) + "\n",
    "utf8",
  );
  console.log(
    `Generated SQL lint baseline with ${files.length} historical migrations at ${BASELINE_PATH}`,
  );
}

async function main() {
  const args = new Set(process.argv.slice(2));
  if (args.has("--generate-baseline")) {
    await generateBaseline();
    return;
  }

  const lintAll = args.has("--all");
  const skipDbCheck = args.has("--skip-db-check");

  // 1. Drizzle snapshot and migration journal integrity.
  if (!skipDbCheck) {
    console.log("==> Running pnpm db:check");
    runCommand("pnpm", ["db:check"], "pnpm db:check");
  }

  // 2. Verify historical migration integrity against baseline and collect new migrations.
  const files = await listMigrationSqlFiles();
  if (!existsSync(BASELINE_PATH)) {
    throw new Error(
      `Missing ${BASELINE_PATH}. Generate it with: node scripts/lint-sql.mjs --generate-baseline`,
    );
  }
  const baseline = JSON.parse(await readFile(BASELINE_PATH, "utf8"));
  const baselined = baseline.migrations ?? {};

  const modifiedHistorical = [];
  const missingHistorical = [];
  const newMigrations = [];

  for (const [file, expectedHash] of Object.entries(baselined)) {
    if (!existsSync(file)) {
      missingHistorical.push(file);
      continue;
    }
    const actualHash = sha256Normalized(await readFile(file, "utf8"));
    if (actualHash !== expectedHash) {
      modifiedHistorical.push(file);
    }
  }

  for (const file of files) {
    if (!(file in baselined)) {
      newMigrations.push(file);
    }
  }

  if (missingHistorical.length > 0) {
    throw new Error(
      `Historical baselined migration(s) were removed:\n  - ${missingHistorical.join("\n  - ")}`,
    );
  }
  if (modifiedHistorical.length > 0) {
    throw new Error(
      `Historical migration(s) were modified (historical migrations must remain immutable to preserve Drizzle checksums):\n  - ${modifiedHistorical.join("\n  - ")}`,
    );
  }

  console.log(
    `Verified ${Object.keys(baselined).length} historical migrations intact; ${newMigrations.length} new migration(s) to lint.`,
  );

  // 3. Native PostgreSQL syntax validation via pglast (libpg_query) for all migrations + static TS SQL.
  const python = resolvePython();
  console.log("==> Running PostgreSQL syntax parser (pglast / libpg_query)");
  runCommand(
    python,
    ["scripts/check-postgres-sql.py"],
    "pglast SQL syntax check",
  );

  // 4. SQLFluff formatting & linting + Squawk migration safety on new migrations (or --all).
  const targetFiles = lintAll ? files : newMigrations;
  if (targetFiles.length === 0) {
    console.log(
      "==> No new unbaselined SQL migrations; skipping SQLFluff and Squawk file lint.",
    );
    return;
  }

  console.log(
    `==> Running SQLFluff (postgres) on ${targetFiles.length} file(s)`,
  );
  runCommand(
    resolveBin("sqlfluff"),
    ["lint", "--dialect", "postgres", "--config", ".sqlfluff", ...targetFiles],
    "SQLFluff PostgreSQL lint",
  );

  console.log(
    `==> Running Squawk migration safety on ${targetFiles.length} file(s)`,
  );
  runCommand(
    resolveBin("squawk"),
    ["--config", ".squawk.toml", ...targetFiles],
    "Squawk migration safety check",
  );
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
});
