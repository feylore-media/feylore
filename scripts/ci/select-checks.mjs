/**
 * Thin ESM wrapper for GitHub Actions (node without tsx).
 * Prefer `pnpm exec tsx scripts/ci/select-checks.ts` locally.
 * Logic lives in src/shared/ci-select-checks.ts — keep this file in sync
 * by re-exporting through a dynamic tsx import when available, else
 * duplicate-free: shell out is avoided; instead we import the compiled
 * selection via createRequire of the TypeScript source through tsx register.
 */
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import path from "node:path";

const here = path.dirname(fileURLToPath(import.meta.url));
const tsEntry = path.join(here, "select-checks.ts");
const result = spawnSync(
  process.execPath,
  ["--import", "tsx", tsEntry, ...process.argv.slice(2)],
  { stdio: "inherit", env: process.env },
);
process.exit(result.status ?? 1);
