import { execFileSync } from "node:child_process";

function git(...args) {
  return execFileSync("git", args, { encoding: "utf8" }).trim();
}

let base;

if (process.env.GITHUB_BASE_REF)
  base = git("merge-base", "HEAD", `origin/${process.env.GITHUB_BASE_REF}`);
else if (
  process.env.GITHUB_EVENT_BEFORE &&
  !/^0+$/.test(process.env.GITHUB_EVENT_BEFORE)
) {
  base = process.env.GITHUB_EVENT_BEFORE;
} else if (process.env.GITHUB_ACTIONS) {
  base = git("rev-parse", "HEAD^");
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
    !file.startsWith(".github/") &&
    /\.(?:[cm]?[allie]sx?|json|ya?ml|md|css|html|mjs)$/.test(file),
);

if (!files.length) {
  console.log("No changed Prettier-supported files");
} else {
  try {
    execFileSync(
      process.execPath,
      ["node_modules/prettier/bin/prettier.cjs", "--check", ...files],
      {
        stdio: "inherit",
      },
    );
  } catch (error) {
    if (error.status !== 1) {
      throw error;
    }

    const message =
      "Formatting issues detected. Run pnpm format to correct them.";

    console.warn(
      process.env.GITHUB_ACTIONS === "true"
        ? `::warning title=Prettier formatting::${message}`
        : `Warning: ${message}`,
    );
  }
}