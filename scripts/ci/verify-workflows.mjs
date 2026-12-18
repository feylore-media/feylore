import fs from "node:fs";
import path from "node:path";

const workflowsDir = ".github/workflows";
const ci = fs.readFileSync(path.join(workflowsDir, "ci.yml"), "utf8");
const app = fs.readFileSync("src/server/http/app.ts", "utf8");
const ingestionDiagnostics = fs.readFileSync(
  "scripts/ci/run-ingestion-media-tests.sh",
  "utf8",
);
const perf = fs.readFileSync(
  path.join(workflowsDir, "performance.yml"),
  "utf8",
);
const nightly = fs.readFileSync(path.join(workflowsDir, "nightly.yml"), "utf8");
const release = fs.readFileSync(path.join(workflowsDir, "release.yml"), "utf8");
const changedFiles = fs.readFileSync(
  "scripts/ci/resolve-changed-files.mjs",
  "utf8",
);
const developRulesetPath = ".github/rulesets/develop-required-ci.json";
const developRuleset = JSON.parse(fs.readFileSync(developRulesetPath, "utf8"));
const nightlyCandidateJob =
  nightly.split("  image-candidate:")[1]?.split("\n  publish:")[0] ?? "";
const workflowFiles = fs
  .readdirSync(workflowsDir)
  .filter((f) => f.endsWith(".yml") || f.endsWith(".yaml"))
  .map((f) => path.join(workflowsDir, f));

// Verify every local script and composite action referenced in workflows exists.
const missingRefs = [];
const scriptRefPattern =
  /\b(?:node|python3?|tsx|bash|sh)\s+(?:-[^\s]+\s+)*(scripts\/[A-Za-z0-9._/-]+\.(?:mjs|cjs|js|ts|py|sh))/g;
const actionRefPattern = /uses:\s*(\.\/\.github\/actions\/[A-Za-z0-9._/-]+)/g;

for (const wfPath of workflowFiles) {
  const content = fs.readFileSync(wfPath, "utf8");
  for (const match of content.matchAll(scriptRefPattern)) {
    const scriptPath = match[1];
    if (!fs.existsSync(scriptPath)) {
      missingRefs.push(`${wfPath} -> missing script ${scriptPath}`);
    }
  }
  for (const match of content.matchAll(actionRefPattern)) {
    const actionDir = match[1].replace(/^\.\//, "");
    const actionYml = path.join(actionDir, "action.yml");
    const actionYaml = path.join(actionDir, "action.yaml");
    if (!fs.existsSync(actionYml) && !fs.existsSync(actionYaml)) {
      missingRefs.push(`${wfPath} -> missing composite action ${actionDir}`);
    }
  }
}

// Verify every write-test-summary.mjs call in ci.yml is guarded for pre-checkout failures.
const summaryCallLines = ci
  .split(/\r?\n/)
  .filter((line) => line.includes("node scripts/write-test-summary.mjs"));
const summaryGuardCount = (
  ci.match(/\[ -f scripts\/write-test-summary\.mjs \]/g) ?? []
).length;
const ciArtifactCount = (ci.match(/uses:\s*actions\/upload-artifact@/g) ?? [])
  .length;
const ciHiddenArtifactCount = (
  ci.match(
    /uses:\s*actions\/upload-artifact@[\s\S]*?include-hidden-files:\s*true/g,
  ) ?? []
).length;

const coderabbitPath = ".coderabbit.yaml";
const coderabbitExists = fs.existsSync(coderabbitPath);
const coderabbitContent = coderabbitExists
  ? fs.readFileSync(coderabbitPath, "utf8")
  : "";

const checks = [
  [
    "ci cancels superseded PR runs",
    /cancel-in-progress:\s*\$\{\{\s*github\.event_name\s*==\s*'pull_request'\s*\}\}/.test(
      ci,
    ),
  ],
  [
    "ci has aggregate required job",
    /ci-required:/.test(ci) && /name:\s*CI required/.test(ci),
  ],
  [
    "ci supports explicit full validation and conservatively resolves changed ranges",
    /full_validation:/.test(ci) &&
      /FORCE_FULL_VALIDATION/.test(ci) &&
      /before\}\.\./.test(changedFiles) &&
      /--no-renames/.test(changedFiles) &&
      /git diff failed; using full validation/.test(changedFiles) &&
      /pull request comparison range unavailable/.test(changedFiles),
  ],
  [
    "ci filters docker from both selected jobs and aggregate input",
    /DOCKER_INPUT/.test(ci) &&
      /x\.jobs=x\.jobs\.filter\(j=>j!==\x27docker\x27\)/.test(ci),
  ],
  ["ci does not pull postgres Docker images", !/image:\s*postgres:/i.test(ci)],
  [
    "nightly does not pull postgres Docker images",
    !/image:\s*postgres:/i.test(nightly),
  ],
  [
    "performance does not pull postgres Docker images",
    !/image:\s*postgres:/i.test(perf),
  ],
  [
    "all workflow script and local action references exist",
    missingRefs.length === 0,
  ],
  [
    "ci guards write-test-summary calls against pre-checkout failures",
    summaryCallLines.length > 0 && summaryGuardCount >= summaryCallLines.length,
  ],
  [
    "ci uploads hidden Vitest report files",
    ciArtifactCount > 0 && ciHiddenArtifactCount === ciArtifactCount,
  ],
  [
    "coderabbit auto_apply_labels enabled",
    coderabbitExists && /auto_apply_labels:\s*true/.test(coderabbitContent),
  ],
  ["performance has no schedule", !/^\s*schedule:/m.test(perf)],
  [
    "performance is workflow_dispatch only",
    /workflow_dispatch:/.test(perf) && !/^\s*pull_request:/m.test(perf),
  ],
  ["performance contents: read", /contents:\s*read/.test(perf)],
  [
    "nightly does not require performance",
    !/performance\.yml/.test(nightly) && !/ingest:benchmark/.test(nightly),
  ],
  [
    "nightly explicitly requests full validation and summarizes failures",
    /full_validation:\s*true/.test(nightly) &&
      /nightly-result:[\s\S]*?if:\s*always\(\)/.test(nightly) &&
      /Nightly validation incomplete/.test(nightly),
  ],
  [
    "nightly image build and validation run independently",
    /needs:\s*select-commit/.test(nightlyCandidateJob) &&
      !/needs:\s*\[[^\]]*validate/.test(nightlyCandidateJob),
  ],
  [
    "nightly publishes only after validation and image checks succeed",
    /publish:[\s\S]*?needs:\s*\[select-commit, validate, image-candidate\]/.test(
      nightly,
    ) &&
      /needs\.validate\.result == 'success'[\s\S]*?needs\.image-candidate\.result == 'success'/.test(
        nightly,
      ),
  ],
  [
    "test rate-limit override cannot change production limits",
    /config\.NODE_ENV === "test"\s*\? \(options\.rateLimitMax \?\? 200\) : 200/.test(
      app,
    ),
  ],
  [
    "nightly serializes runs and rejects stale candidates before publishing",
    /group:\s*nightly-develop[\s\S]*?cancel-in-progress:\s*false/.test(
      nightly,
    ) &&
      /Confirm candidate is still the develop head[\s\S]*?Refusing stale nightly candidate/.test(
        nightly,
      ),
  ],
  [
    "nightly summary values do not trigger shell command substitution",
    !/echo\s+"[^\n]*`(?:\$DIGEST|\$SHA|nightly)/.test(nightly),
  ],
  [
    "ingestion diagnostics sample sessions across isolated test databases",
    /SELECT clock_timestamp\(\), datname, pid/.test(ingestionDiagnostics) &&
      /WHERE datname IS NOT NULL/.test(ingestionDiagnostics) &&
      !/datname = current_database\(\)/.test(ingestionDiagnostics),
  ],
  [
    "nightly builds one unpublished multi-platform OCI artifact and promotes it",
    (nightly.match(/docker\/build-push-action@/g) ?? []).length === 1 &&
      /platforms:\s*linux\/amd64,linux\/arm64/.test(nightly) &&
      /outputs:\s*type=oci,dest=\/tmp\/feylore-nightly\.oci\.tar/.test(
        nightly,
      ) &&
      /Upload unpublished multi-platform OCI candidate/.test(nightly) &&
      /skopeo copy --all --preserve-digests/.test(nightly) &&
      /retention-days:\s*1/.test(nightly) &&
      !/docker\/build-push-action@[\s\S]*?publish:[\s\S]*?docker\/build-push-action@/.test(
        nightly,
      ) &&
      !/push:\s*true/.test(nightly),
  ],
  [
    "nightly checks both architectures and keeps vulnerability findings informational",
    /--platform "linux\/\$arch"/.test(nightly) &&
      /skopeo copy --override-os linux --override-arch "\$arch"/.test(
        nightly,
      ) &&
      /feylore:nightly-amd64/.test(nightly) &&
      /feylore:nightly-arm64/.test(nightly) &&
      /for port in 3000 3001/.test(nightly) &&
      /Report AMD64 vulnerability findings[\s\S]*?exit-code: "0"/.test(
        nightly,
      ) &&
      /Report ARM64 vulnerability findings[\s\S]*?exit-code: "0"/.test(nightly),
  ],
  [
    "nightly blocks secret findings on both architectures",
    /Scan AMD64 image layers for secrets[\s\S]*?exit-code: "1"/.test(nightly) &&
      /Scan ARM64 image layers for secrets[\s\S]*?exit-code: "1"/.test(
        nightly,
      ) &&
      !/continue-on-error:\s*true/.test(nightly),
  ],
  [
    "develop ruleset requires pull requests and the stable CI aggregate",
    developRuleset.enforcement === "active" &&
      developRuleset.conditions.ref_name.include.includes(
        "refs/heads/develop",
      ) &&
      developRuleset.rules.some((rule) => rule.type === "pull_request") &&
      developRuleset.rules.some(
        (rule) =>
          rule.type === "required_status_checks" &&
          rule.parameters.required_status_checks.some(
            (check) => check.context === "CI / CI required",
          ),
      ),
  ],
  [
    "stable release builds, scans, smoke-tests and promotes one multi-platform candidate",
    (release.match(/docker\/build-push-action@/g) ?? []).length === 1 &&
      /platforms:\s*linux\/amd64,linux\/arm64/.test(release) &&
      /outputs:\s*type=oci,dest=\/tmp\/feylore-release\.oci\.tar/.test(
        release,
      ) &&
      /Smoke test both candidate architectures/.test(release) &&
      /Scan AMD64 candidate vulnerabilities/.test(release) &&
      /Scan ARM64 candidate vulnerabilities/.test(release) &&
      /Scan AMD64 candidate for secrets/.test(release) &&
      /Scan ARM64 candidate for secrets/.test(release) &&
      /skopeo copy --all --preserve-digests/.test(release) &&
      /steps\.candidate\.outputs\.digest/.test(release) &&
      !/push:\s*true/.test(release),
  ],
];

let failed = false;
for (const [name, ok] of checks) {
  console.log(`${ok ? "OK" : "FAIL"}  ${name}`);
  if (!ok) failed = true;
}
if (missingRefs.length > 0) {
  for (const ref of missingRefs) {
    console.error(`MISSING  ${ref}`);
  }
}
if (failed) process.exit(1);
