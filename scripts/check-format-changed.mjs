import { execFileSync } from "node:child_process";

function git(...args) {
  return execFileSync("git", args, { encoding: "utf8" }).trim();
}

function runPrettierCheck(files) {
  execFileSync(
    process.execPath,
    ["node_modules/prettier/bin/prettier.cjs", "--check", ...files],
    { stdio: "inherit" },
  );
}

const mode = process.env.FORMAT_CHECK_MODE ?? "changed";

if (mode === "all") {
  runPrettierCheck(["."]);
  process.exit(0);
}

let base;

if (process.env.GITHUB_BASE_REF) {
  base = git("merge-base", "HEAD", `origin/${process.env.GITHUB_BASE_REF}`);
} else if (
  process.env.GITHUB_EVENT_BEFORE &&
  !/^0+$/.test(process.env.GITHUB_EVENT_BEFORE)
) {
  base = process.env.GITHUB_EVENT_BEFORE;
} else if (process.env.GITHUB_ACTIONS) {
  try {
    base = git("rev-parse", "HEAD^");
  } catch {
    base = undefined;
  }
}

const changed = new Set([
  ...(base
    ? git("diff", "--name-only", "--diff-filter=ACMR", base, "HEAD").split("\n")
    : []),
  ...git("diff", "--name-only", "--diff-filter=ACMR").split("\n"),
  ...git("ls-files", "--others", "--exclude-standard").split("\n"),
]);

const files = [...changed].filter(
  (file) =>
    file &&
    !file.startsWith(".github/") &&
    /\.(?:[cm]?[jt]sx?|json|ya?ml|md|css|html|mjs)$/.test(file),
);

if (!files.length) {
  console.log("No changed Prettier-supported files");
  process.exit(0);
}

try {
  runPrettierCheck(files);
} catch (error) {
  const message =
    "Formatting issues detected. Run pnpm format to correct them.";
  if (process.env.GITHUB_ACTIONS === "true") {
    console.error(`::error title=Prettier formatting::${message}`);
  } else {
    console.error(message);
  }
  process.exit(typeof error.status === "number" ? error.status : 1);
}
