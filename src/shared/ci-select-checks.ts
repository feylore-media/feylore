/**
 * Centralized change-aware CI selection (shared with scripts/ci/select-checks.mjs).
 * Keep the .mjs wrapper thin and re-export from here for typed tests.
 */

export type RoutineJob =
  "quality" | "sql" | "frontend" | "backend" | "api" | "docker";

export type Selection = {
  jobs: RoutineJob[];
  changeClass: string;
  reasons: string[];
  conservative: boolean;
};

const SHARED_INFRA = [
  /^package\.json$/,
  /^pnpm-lock\.yaml$/,
  /^tsconfig(\..+)?\.json$/,
  /^vitest(\..+)?\.config\.ts$/,
  /^drizzle\//,
  /^\.github\/(workflows|actions)\//,
  /^scripts\/(ci|check-|assert-|write-test|lint-sql|sql-lint-baseline)/,
  /^\.(sqlfluff|squawk\.toml)$/,
  /^tests\/(partitions|helpers|global|setup)/,
  /^tests\/ci-/,
  /^src\/server\/(db|context|config|security)\//,
  /^src\/server\/modules\/(jobs|authorization)\//,
  /^src\/shared\/(permissions|errors|task-platform|ci-select)/,
];

const INGESTION = [
  /^src\/server\/modules\/ingest\//,
  /^src\/shared\/ingestion/,
  /^src\/shared\/ingest/,
  /^src\/shared\/audio-ingest/,
  /^src\/shared\/media-formats/,
  /^tests\/ingest/,
  /^tests\/ingestion/,
  /^tests\/movies-ingest/,
  /^scripts\/ingestion\//,
  /^drizzle\/00(58|59|60|61|62|63|64|65|68|85)_/,
];

const FRONTEND = [
  /^src\/web\//,
  /^tests\/web\//,
  /^index\.html$/,
  /^vite\.config/,
  /^public\//,
];

const BACKEND_DOMAIN = [
  /^src\/server\//,
  /^src\/shared\//,
  /^processors\//,
  /^tests\//,
];

/** Shared modules imported by web (and server); changes need Frontend too. */
const SHARED_MODULES = [/^src\/shared\//];

const API_HINTS = [
  /^src\/server\/http\//,
  /^src\/server\/modules\/(?!ingest\/)/,
  /^tests\/(?!ingest|ingestion|web\/)/,
  /^drizzle\//,
];

const DOCS_ONLY = [/^docs\//, /^.*\.md$/, /^\.cursor\//, /^AGENTS\.md$/];

function matches(file: string, patterns: RegExp[]) {
  const normalized = file.replaceAll("\\", "/");
  return patterns.some((p) => p.test(normalized));
}

function sortJobs(jobs: Set<RoutineJob>): RoutineJob[] {
  const order: RoutineJob[] = [
    "quality",
    "sql",
    "frontend",
    "backend",
    "api",
    "docker",
  ];
  return order.filter((j) => jobs.has(j));
}

export function selectRoutineChecks(files: string[]): Selection {
  const normalized = [
    ...new Set(files.map((f) => f.replaceAll("\\", "/")).filter(Boolean)),
  ];
  const reasons: string[] = [];
  const jobs = new Set<RoutineJob>();

  jobs.add("quality");
  reasons.push("quality always runs");

  if (normalized.length === 0) {
    jobs.add("sql");
    jobs.add("frontend");
    jobs.add("backend");
    jobs.add("api");
    jobs.add("docker");
    return {
      jobs: sortJobs(jobs),
      changeClass: "empty",
      reasons: [...reasons, "no files → broader fallback"],
      conservative: true,
    };
  }

  const shared = normalized.filter((f) => matches(f, SHARED_INFRA));
  const ingestion = normalized.filter((f) => matches(f, INGESTION));
  const frontend = normalized.filter((f) => matches(f, FRONTEND));
  const docs = normalized.filter((f) => matches(f, DOCS_ONLY));
  const backend = normalized.filter((f) => matches(f, BACKEND_DOMAIN));
  const apiHints = normalized.filter((f) => matches(f, API_HINTS));

  const classified = new Set([
    ...shared,
    ...ingestion,
    ...frontend,
    ...docs,
    ...backend,
  ]);
  const unknown = normalized.filter((f) => !classified.has(f));

  if (shared.length || unknown.length) {
    jobs.add("sql");
    jobs.add("frontend");
    jobs.add("backend");
    jobs.add("api");
    jobs.add("docker");
    if (shared.length)
      reasons.push(`shared infra: ${shared.slice(0, 5).join(", ")}`);
    if (unknown.length)
      reasons.push(`unknown paths fallback: ${unknown.slice(0, 5).join(", ")}`);
    return {
      jobs: sortJobs(jobs),
      changeClass: shared.length ? "shared-infrastructure" : "unknown",
      reasons,
      conservative: true,
    };
  }

  if (docs.length === normalized.length) {
    reasons.push("documentation-only");
    return {
      jobs: sortJobs(jobs),
      changeClass: "documentation",
      reasons,
      conservative: false,
    };
  }

  const onlyFrontend =
    frontend.length > 0 &&
    normalized.every((f) => matches(f, FRONTEND) || matches(f, DOCS_ONLY));
  if (onlyFrontend) {
    jobs.add("frontend");
    reasons.push("frontend/web-only");
    return {
      jobs: sortJobs(jobs),
      changeClass: "frontend",
      reasons,
      conservative: false,
    };
  }

  const sharedModules = normalized.filter((f) => matches(f, SHARED_MODULES));

  if (
    ingestion.length &&
    normalized.every(
      (f) =>
        matches(f, INGESTION) || matches(f, DOCS_ONLY) || matches(f, FRONTEND),
    )
  ) {
    jobs.add("sql");
    jobs.add("backend");
    // Shared ingestion/format modules have web consumers (admin UI).
    if (frontend.length || sharedModules.length) jobs.add("frontend");
    reasons.push("ingestion-focused");
    if (sharedModules.length)
      reasons.push(`shared modules: ${sharedModules.slice(0, 5).join(", ")}`);
    return {
      jobs: sortJobs(jobs),
      changeClass: "ingestion",
      reasons,
      conservative: false,
    };
  }

  if (sharedModules.length) {
    jobs.add("frontend");
    jobs.add("backend");
    reasons.push(`shared modules: ${sharedModules.slice(0, 5).join(", ")}`);
  }
  if (ingestion.length) {
    jobs.add("backend");
    reasons.push("includes ingestion paths");
  }
  if (frontend.length) {
    jobs.add("frontend");
    reasons.push("includes frontend paths");
  }
  if (apiHints.length || backend.length) {
    if (backend.length) {
      jobs.add("sql");
      jobs.add("backend");
      reasons.push("includes backend paths");
    }
    if (apiHints.length) {
      jobs.add("sql");
      jobs.add("api");
      reasons.push("includes api/database paths");
    }
  }
  if (
    !jobs.has("api") &&
    normalized.some(
      (f) => /^src\/server\/http\//.test(f) || /^drizzle\//.test(f),
    )
  ) {
    jobs.add("api");
    reasons.push("http or drizzle changes");
  }
  if (
    normalized.some((f) =>
      /^(Dockerfile|docker-compose|package\.json|\.dockerignore)/.test(f),
    )
  ) {
    jobs.add("docker");
    reasons.push("packaging changes");
  }

  if (jobs.size <= 1) {
    jobs.add("sql");
    jobs.add("frontend");
    jobs.add("backend");
    jobs.add("api");
    reasons.push("narrow selection → broader fallback");
    return {
      jobs: sortJobs(jobs),
      changeClass: "unknown",
      reasons,
      conservative: true,
    };
  }

  let changeClass = "backend";
  if (ingestion.length && !apiHints.length) changeClass = "ingestion";
  else if (frontend.length && backend.length) changeClass = "mixed";
  else if (frontend.length) changeClass = "frontend";

  return {
    jobs: sortJobs(jobs),
    changeClass,
    reasons,
    conservative: false,
  };
}
