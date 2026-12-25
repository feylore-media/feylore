/**
 * Centralized change-aware CI selection (shared with scripts/ci/select-checks.ts).
 * Deterministic and authoritative — PR labels (e.g. CodeRabbit) never override this logic.
 */

export type RoutineJob =
  | "quality"
  | "sql"
  | "frontend"
  | "backend-unit"
  | "db-migrations"
  | "integration-core"
  | "integration-media"
  | "integration-user"
  | "integration-ingestion-core"
  | "integration-ingestion-media"
  | "integration-recovery"
  | "docker";

export type Selection = {
  jobs: RoutineJob[];
  changeClass: string;
  reasons: string[];
  conservative: boolean;
};

const ALL_ROUTINE_JOBS: RoutineJob[] = [
  "quality",
  "sql",
  "frontend",
  "backend-unit",
  "db-migrations",
  "integration-core",
  "integration-media",
  "integration-user",
  "integration-ingestion-core",
  "integration-ingestion-media",
  "integration-recovery",
  "docker",
];

const ALL_INTEGRATION_JOBS: RoutineJob[] = [
  "db-migrations",
  "integration-core",
  "integration-media",
  "integration-user",
  "integration-ingestion-core",
  "integration-ingestion-media",
  "integration-recovery",
];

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
  /^tests\/(ci-|sql-lint|test-partitions)/,
  /^src\/server\/(db|context|config|security)\//,
  /^src\/server\/modules\/(jobs|authorization)\//,
  /^src\/shared\/(permissions|errors|task-platform|ci-select)/,
];

const INGESTION = [
  /^src\/server\/modules\/intake\//,
  /^src\/server\/modules\/media-extraction\//,
  /^src\/server\/modules\/media-processing\//,
  /^src\/shared\/intake/,
  /^src\/shared\/media-processing/,
  /^src\/shared\/media-formats/,
  /^tests\/intake-/,
  /^tests\/ingest-/,
  /^tests\/ingestion-/,
  /^tests\/media-processing/,
  /^tests\/worker-idle-budget/,
  /^tests\/movies-ingest/,
  /^tests\/job-/,
  /^tests\/jobs-/,
  /^tests\/task-platform/,
  /^scripts\/ingestion\//,
];

const MEDIA_DOMAIN = [
  /^src\/server\/modules\/(books|audiobooks|music|movies|tv|podcasts|metadata|people|physical|playback|shelves|epub|publications|media|ttrpg)\//,
  /^tests\/(books-|audiobooks-|music-|movies-|tv-|podcasts-|metadata-|people-|physical-|playback-|shelves|epub-|goodreads-|mp4-|m3u-|media-|isbn-|hardcover-|open-library-|publication-|custom-metadata-)/,
  /^tests\/providers\//,
];

const USER_DOMAIN = [
  /^src\/server\/modules\/(clubs|reading|ratings|stats|presence|profiles|achievements|challenges|calendar|home|activity|themes|users)\//,
  /^tests\/(club|clubs|reading-|ratings-|stats-|presence|profile-|user-|achievements|challenges|calendar-|home-|activity|theme-persistence|goal-|goals-|username)/,
];

const CORE_DOMAIN = [
  /^src\/server\/http\//,
  /^src\/server\/modules\/(admin|administration|auth|oidc|maintenance|notifications|fonts|privacy|downloads|settings|orders|storage|system|libraries)\//,
  /^tests\/(admin|administration|auth-|oidc|maintenance|notification|fonts-|privacy-|downloads|library-settings|orders|foundation|rbac-|system-|application-config|production-config|demo-seed|disabled-module-storage|baseline-schema-seed)/,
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

const DOCS_ONLY = [
  /^docs\//,
  /^.*\.md$/,
  /^\.cursor\//,
  /^AGENTS\.md$/,
  /^\.coderabbit\.yaml$/,
];

const DOCKER_PACKAGING = [
  /^(Dockerfile|docker-compose|compose\.yaml|\.dockerignore)/,
];

function matches(file: string, patterns: RegExp[]) {
  const normalized = file.replaceAll("\\", "/");
  return patterns.some((p) => p.test(normalized));
}

function sortJobs(jobs: Set<RoutineJob>): RoutineJob[] {
  return ALL_ROUTINE_JOBS.filter((j) => jobs.has(j));
}

function addAllRoutine(jobs: Set<RoutineJob>) {
  for (const job of ALL_ROUTINE_JOBS) jobs.add(job);
}

function addAllIntegration(jobs: Set<RoutineJob>) {
  for (const job of ALL_INTEGRATION_JOBS) jobs.add(job);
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
    addAllRoutine(jobs);
    return {
      jobs: sortJobs(jobs),
      changeClass: "empty",
      reasons: [...reasons, "no files → broader fallback"],
      conservative: true,
    };
  }

  const shared = normalized.filter((f) => matches(f, SHARED_INFRA));
  const ingestion = normalized.filter((f) => matches(f, INGESTION));
  const media = normalized.filter((f) => matches(f, MEDIA_DOMAIN));
  const user = normalized.filter((f) => matches(f, USER_DOMAIN));
  const core = normalized.filter((f) => matches(f, CORE_DOMAIN));
  const frontend = normalized.filter((f) => matches(f, FRONTEND));
  const docs = normalized.filter((f) => matches(f, DOCS_ONLY));
  const backend = normalized.filter((f) => matches(f, BACKEND_DOMAIN));
  const dockerFiles = normalized.filter((f) => matches(f, DOCKER_PACKAGING));

  const classified = new Set([
    ...shared,
    ...ingestion,
    ...media,
    ...user,
    ...core,
    ...frontend,
    ...docs,
    ...backend,
    ...dockerFiles,
  ]);
  const unknown = normalized.filter((f) => !classified.has(f));

  if (shared.length || unknown.length) {
    addAllRoutine(jobs);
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

  if (frontend.length || sharedModules.length) {
    jobs.add("frontend");
    if (frontend.length) reasons.push("includes frontend paths");
    if (sharedModules.length)
      reasons.push(`shared modules: ${sharedModules.slice(0, 5).join(", ")}`);
  }

  if (backend.length || ingestion.length) {
    jobs.add("sql");
    jobs.add("backend-unit");
  }

  if (ingestion.length) {
    jobs.add("integration-ingestion-core");
    jobs.add("integration-ingestion-media");
    jobs.add("integration-recovery");
    reasons.push("includes ingestion/worker paths");
  }

  if (media.length) {
    jobs.add("integration-media");
    reasons.push("includes media domain paths");
  }

  if (user.length) {
    jobs.add("integration-user");
    reasons.push("includes user/social domain paths");
  }

  if (core.length) {
    jobs.add("integration-core");
    reasons.push("includes core/http/admin paths");
  }

  // Fail open to all integration jobs for backend files not matched by a specific domain bucket.
  const domainClassified = new Set([
    ...ingestion,
    ...media,
    ...user,
    ...core,
    ...frontend,
    ...docs,
    ...dockerFiles,
  ]);
  const unclassifiedBackend = backend.filter((f) => !domainClassified.has(f));
  if (unclassifiedBackend.length) {
    addAllIntegration(jobs);
    reasons.push(
      `broad backend paths: ${unclassifiedBackend.slice(0, 5).join(", ")}`,
    );
  }

  if (dockerFiles.length) {
    jobs.add("docker");
    reasons.push("packaging changes");
  }

  if (jobs.size <= 1) {
    addAllRoutine(jobs);
    reasons.push("narrow selection → broader fallback");
    return {
      jobs: sortJobs(jobs),
      changeClass: "unknown",
      reasons,
      conservative: true,
    };
  }

  let changeClass = "backend";
  if (
    ingestion.length &&
    !media.length &&
    !user.length &&
    !core.length &&
    !unclassifiedBackend.length
  ) {
    changeClass = "ingestion";
  } else if (frontend.length && backend.length) {
    changeClass = "mixed";
  } else if (frontend.length) {
    changeClass = "frontend";
  } else if (dockerFiles.length && !backend.length) {
    changeClass = "docker";
  }

  return {
    jobs: sortJobs(jobs),
    changeClass,
    reasons,
    conservative: false,
  };
}
