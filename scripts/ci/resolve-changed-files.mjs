#!/usr/bin/env node
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

const ZERO_SHA = /^0+$/;
const SHA = /^[0-9a-f]{40}$/i;

/**
 * Resolve a conservative git diff range from a GitHub event payload.
 * Pull requests use the merge-base range; pushes compare the pre-push and
 * resulting trees, so a multi-commit push is handled as one complete change.
 * A missing or unsafe range is represented as full validation.
 */
export function resolveDiffRange({ eventName, event, forceFull = false }) {
  if (forceFull) return { full: true, reason: "full validation requested" };

  if (eventName === "pull_request") {
    const base = event?.pull_request?.base?.sha;
    const head = event?.pull_request?.head?.sha;
    if (
      typeof base !== "string" ||
      !SHA.test(base) ||
      typeof head !== "string" ||
      !SHA.test(head)
    ) {
      return {
        full: true,
        reason: "pull request comparison range unavailable",
      };
    }
    return { full: false, range: `${base}...${head}` };
  }

  if (eventName === "push") {
    const before = event?.before;
    const after = event?.after;
    if (
      typeof before !== "string" ||
      !SHA.test(before) ||
      ZERO_SHA.test(before) ||
      typeof after !== "string" ||
      !SHA.test(after)
    ) {
      return { full: true, reason: "push comparison range unavailable" };
    }
    return { full: false, range: `${before}..${after}` };
  }

  return {
    full: true,
    reason: `${eventName || "unknown event"} has no safe diff range`,
  };
}

/** Run a diff and fall back to full validation for any unavailable range. */
export function resolveChangedFiles(input, runDiff) {
  const resolved = resolveDiffRange(input);
  if (resolved.full) return { ...resolved, files: [] };
  try {
    const files = runDiff(resolved.range);
    if (
      !Array.isArray(files) ||
      files.some((file) => typeof file !== "string" || /[\r\n\0]/.test(file))
    ) {
      return {
        full: true,
        reason: "git diff returned paths that cannot be safely line encoded",
        files: [],
      };
    }
    return { full: false, range: resolved.range, files };
  } catch {
    return {
      full: true,
      reason: "git diff failed; using full validation",
      files: [],
    };
  }
}

function main() {
  const payload = JSON.parse(
    fs.readFileSync(process.env.GITHUB_EVENT_PATH, "utf8"),
  );
  const fullRequested = process.env.FORCE_FULL_VALIDATION === "true";
  const result = resolveChangedFiles(
    {
      eventName: process.env.GITHUB_EVENT_NAME,
      event: payload,
      forceFull: fullRequested,
    },
    (range) =>
      execFileSync(
        "git",
        ["diff", "--name-only", "--no-renames", "-z", range],
        {
          encoding: "utf8",
        },
      )
        .split("\0")
        .filter(Boolean),
  );

  const output = process.env.CHANGED_FILES_OUTPUT;
  if (!output) throw new Error("CHANGED_FILES_OUTPUT is required");
  fs.writeFileSync(
    path.resolve(output),
    result.files.join("\n") + (result.files.length ? "\n" : ""),
    "utf8",
  );
  console.log(
    result.full
      ? `Full validation: ${result.reason}`
      : `Changed paths in ${result.range}: ${result.files.length}`,
  );
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href
) {
  main();
}
