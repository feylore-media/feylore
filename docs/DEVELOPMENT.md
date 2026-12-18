# Feylore Development Guide

## Prerequisites

- **Node.js 26 LTS** required
- **pnpm 11.24.0**, as pinned in `package.json`
- **Docker** (for PostgreSQL)
- **Git**
- **FFmpeg/FFprobe on the worker PATH** for media conversion, duration inspection and embedded MP4 chapters. The unified production image already includes them. Native development workers must provide these existing runtime tools; a missing executable is an operational failure, not evidence that an M4B has no chapters. Chapter inspection is bounded and does not require a new JavaScript package.

## Quick start

```bash
pnpm install
cp .env.example .env
docker compose -f compose.dev.yaml up -d
pnpm db:migrate
pnpm db:seed
pnpm dev
```

Open http://localhost:5173 (Vite dev proxy to API on 3000).

First visit: `/setup` creates the initial Admin user when no users exist.

## Environment variables

| Variable                            | Required   | Description                                                          |
| ----------------------------------- | ---------- | -------------------------------------------------------------------- |
| `DATABASE_URL`                      | Yes        | PostgreSQL connection string                                         |
| `SESSION_SECRET`                    | Yes (prod) | Pepper for session token hashing                                     |
| `NODE_ENV`                          | No         | `development` \| `production` \| `test`                              |
| `PORT`                              | No         | API port (default 3000)                                              |
| `HOST`                              | No         | Bind address (default 0.0.0.0)                                       |
| `STORAGE_ROOT`                      | Yes        | Default managed storage root (server-only)                           |
| `INGEST_ROOT`                       | No         | Filesystem ingest root (e.g. `./ingest`)                             |
| `LIBRARY_BOOKS_ROOT`                | No         | Books library mount (e.g. `./library/books`)                         |
| `MAX_UPLOAD_BYTES`                  | No         | Browser upload size limit (default 500MB)                            |
| `MAX_UPLOAD_FILES`                  | No         | Browser upload file count limit (default 10)                         |
| `INGEST_STABILITY_MS`               | No         | Minimum stable observation interval (default 2000ms)                 |
| `INGEST_RECONCILE_MS`               | No         | Watched intake reconciliation interval (default 60000ms)             |
| `INGEST_ARCHIVE_MAX_BYTES`          | No         | Maximum compressed EPUB size (default 512MiB)                        |
| `ARCHIVE_READER_PATH`              | No         | Absolute official 7-Zip 26.06+ executable; Docker bundles `/usr/local/bin/7zz`, Windows defaults to Program Files/7-Zip/7z.exe |
| `ARCHIVE_READER_MEMORY_MIB`        | No         | Per-decoder memory ceiling, 64–2048 MiB (default 512); Linux address-space limit, Windows process commit limit |
| `ARCHIVE_READER_TIMEOUT_MS`        | No         | Per-command wall/CPU ceiling, 100–300000 ms (default 30000), plus bounded Windows launcher startup allowance |
| `INGEST_ARCHIVE_MAX_EXPANDED_BYTES` | No         | Maximum total expanded EPUB bytes (default 1GiB)                     |
| `INGEST_ARCHIVE_MAX_ENTRIES`        | No         | Maximum ZIP directory entries (default 10000)                        |
| `INGEST_ARCHIVE_MAX_DEPTH`          | No         | Maximum entry path depth (default 16); nested archives are rejected  |
| `INGEST_TEMP_MAX_BYTES`             | No         | Shared durable extraction reservation ceiling (default 2GiB)         |
| `APP_URL`                           | No         | Public URL for CSRF/origin checks                                    |
| `AUTH_*` / `OIDC_*`                 | No         | Authentication methods; see [AUTHENTICATION.md](./AUTHENTICATION.md) |
| `SMTP_*`                            | No         | Optional email for password reset                                    |

Secrets are never logged. Production requires strong `SESSION_SECRET`.

Standard Compose rotates application stdout with `FEYLORE_LOG_MAX_SIZE` (default `10m`) and `FEYLORE_LOG_MAX_FILES` (default `3`). Native service deployments configure their own stdout rotation. Administration's operational diagnostic retention is separate from stdout, durable task failure history and security audit records; see [Wave C limits and validation](ADMINISTRATION-WAVE-C.md).

RAR/7Z and CBR/CB7 require the official current decoder plus process-limit support: Linux `prlimit` (util-linux), or built-in Windows PowerShell and Job Objects. Install official 7-Zip 26.06+ on native Windows, or run `node scripts/install-archive-reader.mjs .cache/archive-reader` on Linux and export `ARCHIVE_READER_PATH` to that absolute `7zz` path. Native Windows may point the variable at a portable official installation. Do not use old `7za`/p7zip packages lacking current RAR support. Missing/outdated readers or unavailable process limits produce explicit capability-unavailable outcomes and preserve inputs. Docker packages the pinned executable, notices and matching source; its build runs actual RAR/7Z integrity smoke checks. The resource launcher and fixtures under `resources/archive-reader` must accompany native server deployments.

After `pnpm exec tsc -p tsconfig.server.json`, run `node scripts/check-archive-reader.mjs` to exercise the actual configured reader and process limits. This uses tiny deterministic fixtures, not remote media. Generated reader downloads/fixture tooling under `.cache/archive-reader/` stay outside version control. The normal application tests use the configured real reader and fail rather than skip if it is absent. Docker/CI setup uses the same pinned installer; reader setup does not introduce another runtime service.

## Database

```bash
pnpm db:generate   # generate migrations from schema changes
pnpm db:migrate    # apply migrations (explicit; not on app start)
pnpm db:seed       # seed roles, permissions, default data
```

After schema-breaking changes (such as the media identity migration), drop and recreate the development or test database before running `pnpm db:migrate`.

## Development commands

| Command           | Description                     |
| ----------------- | ------------------------------- |
| `pnpm dev`        | API + Vite + ingest worker      |
| `pnpm dev:server` | API only                        |
| `pnpm dev:web`    | Vite only                       |
| `pnpm dev:worker` | Job worker                      |
| `pnpm build`      | Production build (server + web) |
| `pnpm start`      | Run production API              |
| `pnpm worker`     | Run production worker           |

## Testing

```bash
pnpm test:unit
pnpm test:unit:web
pnpm test:unit:server

docker compose -f compose.dev.yaml up -d
docker compose -f compose.dev.yaml exec -T postgres createdb -U feylore feylore_test
export TEST_DATABASE_URL=postgresql://feylore:feylore@localhost:5432/feylore_test
DATABASE_URL=$TEST_DATABASE_URL pnpm db:migrate
pnpm test:integration
pnpm test:integration:backend
pnpm test:integration:api
pnpm test
pnpm test:watch
```

| Script | Scope |
| ------ | ----- |
| `pnpm test:unit` | All unit tests (`tests/web` ∪ server unit list) |
| `pnpm test:unit:web` | Frontend unit tests under `tests/web/` |
| `pnpm test:unit:server` | Server/shared unit tests |
| `pnpm test:integration` | All normal integration tests |
| `pnpm test:integration:backend` | Worker, jobs, ingestion and task-platform integration |
| `pnpm test:integration:api` | Remaining integration tests (HTTP, permissions, upgrades); catch-all for new files |
| `pnpm typecheck:web` | `tsconfig.json` |
| `pnpm typecheck:server` | `tsconfig.server.json` |

Partitions are defined in [tests/partitions.ts](../tests/partitions.ts). `tests/test-partitions.test.ts` permanently asserts that every discovered `*.test.ts` belongs to exactly one CI partition or an opt-in directory/file, listed files exist, and combined selections equal the unions. New root integration tests land in API & Database by default. Explicit acceptance suites under `tests/acceptance` remain opt-in. `tests/ingestion-workload.test.ts` is an individual opt-in file (heavy bounded-workload fixture) and is excluded from normal Backend CI.

The unit suite runs without PostgreSQL. Integration requires an explicit `TEST_DATABASE_URL` whose database name contains the underscore-delimited word `test`; it never falls back to `DATABASE_URL`. The connection must belong to a disposable PostgreSQL instance and have database creation privileges. Global setup migrates a fresh run-owned template once, then each test file receives its own database clone and all child-worker URL aliases point to that clone. Global teardown closes fixture connections and removes only generated databases bearing that run's random prefix. The supplied database is an administration connection, not a shared fixture dataset. Configured development media roots are replaced with temporary test roots. Failed setup or unavailable PostgreSQL fails the run rather than silently skipping tests.

The normal integration selection covers root test files, including PostgreSQL, pg-boss, workers, ingestion, storage, recovery and upgrade paths. Selected skips fail the normal script. Explicit acceptance suites under `tests/acceptance` retain their documented opt-in capability/environment gates and are separate from normal integration selection. Linux backup acceptance needs the PostgreSQL tools packaged by the supported deployment; native Windows intentionally reports `postgres_backup_requires_linux`. Run the normal full integration selection under Linux for backup acceptance.

## CI checks

Pull requests targeting `develop` use **change-aware** routine jobs plus a stable aggregate required check (see [CI-EFFICIENCY.md](CI-EFFICIENCY.md) and [todo_ci.md](todo_ci.md)):

| Check | Responsibilities |
| ----- | ---------------- |
| `CI / Select checks` | Full PR diff → applicable routine jobs (conservative fallback) |
| `CI / Quality` | Lint, changed-file formatting (when selected) |
| `CI / Frontend` | Web types, web unit tests, production web build (when selected) |
| `CI / Backend` | Server types, server unit tests, worker/ingestion integration (when selected) |
| `CI / API & Database` | Migrations, SQL checks, API/permissions/upgrade integration (when selected) |
| `CI / Docker` | Production image build and health smoke (when selected) |
| `CI / CI required` | **Branch protection aggregate** — always runs; validates applicable job outcomes |
| `CodeQL / Analyze` | JavaScript/TypeScript security analysis |

`Performance` is a manual `workflow_dispatch` workflow (one-shot; not on every commit; not required). It generates synthetic datasets, runs the ingestion benchmark and bundle analysis, and uploads artifacts. No large media datasets are committed. Do not schedule it by default. Full integration, resilience, and browser acceptance remain independently requestable; benchmarks and stress stay manual and unscheduled. Local Waves A–B acceptance measurements and limitations are in [ci-baseline-notes.md](ci-baseline-notes.md). Branch protection must require the aggregate name **`CI / CI required`** (administrator action).

## Quality gates

```bash
pnpm typecheck
pnpm typecheck:web
pnpm typecheck:server
pnpm lint
pnpm format:check
pnpm format:check:all
pnpm db:check
pnpm build
pnpm test
```

`pnpm format:check` compares changed Prettier-supported files (including `.ts`/`.tsx`/`.js`/`.jsx`) against the PR base or push before SHA and fails on issues. `FORMAT_CHECK_MODE=all` or `pnpm format:check:all` checks the whole tree. A repository-wide format pass is still outstanding (see [todo_ci.md](todo_ci.md)).

## Local architecture

### Web bundle and offline cache

The production build uses route loading for the EPUB reader and admin pages. HLS.js loads only when a video source needs JavaScript HLS playback; native HLS and ordinary video do not download it. This keeps the initial application chunk below Workbox's default 2 MiB per-file precache limit. Workbox still precaches the lazy chunks so these application scripts remain available offline.

At the September 2026 bundle check, the initial minified JavaScript chunk was 2,471 KiB before splitting and 1,223 KiB afterward. The separately emitted reader and HLS chunks were about 421 KiB and 574 KiB. The complete precache remained about 2,756 KiB across 67 entries because offline reading and playback still need those lazy scripts. Workbox's default limit applies to each file, so no higher limit is needed. To inspect source composition, run `pnpm exec vite build --configLoader native --sourcemap` and then `node scripts/analyze-web-bundle.mjs`. The script reports source sizes, which identify contributors but are not minified bundle sizes.

- **Vite** (5173) proxies `/api` to **Fastify** (3000)
- **PostgreSQL** (5432) via Docker Compose
- **Worker** processes pg-boss jobs separately

## Docker production

```bash
docker compose up -d
# Migrations run via entrypoint or manual step before app starts
```

Services: `postgres`, `app`, `worker`.

## Local ingest folders

For development with filesystem ingest:

| Path              | Purpose                                                                  |
| ----------------- | ------------------------------------------------------------------------ |
| `./ingest`        | Default ingest root (`INGEST_ROOT`) — drop files here for watcher pickup |
| `./library/books` | Default Books library mount (`LIBRARY_BOOKS_ROOT`)                       |

`pnpm dev` starts the API, Vite, and ingest worker (watcher + job handlers). Browser upload uses multipart `POST /api/v1/ingest/upload`; limits are config-only (`MAX_UPLOAD_BYTES`, `MAX_UPLOAD_FILES`).

Enabled watched roots require explicit `ownerUserId` and `defaultLibraryId`; roots provisioned only from environment paths remain inactive for discovery until ownership is configured. The owner must retain import permission and the destination must remain enabled and managed. New watched roots cannot overlap. Existing overlapping roots are reconciled by canonical source observations; conflicting ownership or destinations are rejected. Library scans remain separate from managed intake. Browser parts stream to generated names, with byte/count limits applied by the multipart parser and storage writer. Earlier accepted parts retain their durable items if a later part is rejected.

Books processing policy exposes `identityHashing` (`full`, `on-demand`, `disabled`) and `duplicateHandling` (`reuse`, `review`, `keep`). These control identity matching. Mandatory SHA-256 transfer/archive integrity evidence remains enabled independently. Only the intake owner's holdings participate in matching. Validated ISBNs identify editions; weak metadata matches require review. Import does not overwrite existing canonical metadata.

## Branches and validation

All ordinary development, feature, fix, and Dependabot pull requests target `develop`. `develop` is the integration branch. To prepare a release, open a pull request from this repository's `develop` branch to `main`; `main` holds release-ready commits.

Pull requests and pushes to `develop` use dependency-aware validation from their complete changed range. Pull requests compare the merge base with the full PR head; a push compares the event's `before` and `after` trees, including all commits in that push. Renames are treated as deletion plus addition. Missing or invalid comparison ranges, unknown paths, shared-infrastructure changes, and manual full-validation requests select the complete routine matrix. Nightly explicitly runs that full matrix; it also validates the multi-platform image and reports validation/publication outcomes in the workflow summary. There is no committed OpenAPI specification to validate.

After the `develop` to `main` PR is reviewed and merged, merging or pushing `main` does not publish a stable release. An authorized maintainer explicitly creates a tag in `vMAJOR.MINOR.PATCH` form that matches `package.json`, on a commit reachable from `main`. Only that tag push can publish the GitHub release. The release workflow runs full validation, builds one AMD64/ARM64 OCI candidate, smoke-tests and scans both architectures, then promotes that same digest to stable tags with SBOM and provenance. Manually dispatching the release workflow runs validation without publishing. Nightly selects `develop` and retains its scheduled and manual nightly publishing behavior. Performance and stress tests remain in the separate manually dispatched performance workflow.

The repository ruleset payload at [`.github/rulesets/develop-required-ci.json`](../.github/rulesets/develop-required-ci.json) requires pull requests and the stable `CI / CI required` check on `develop`. It must still be applied in GitHub repository settings by an administrator; workflow code cannot enforce a repository ruleset by itself. Keep stable tag creation restricted to authorized maintainers.

## Maintenance and backup operation

See [maintenance implementation](MAINTENANCE-IMPLEMENTATION.md) for registered operations, reports and isolated targeted validation, and [database backups](DATABASE-BACKUPS.md) for native packaging, limits and disposable restore. Backups default disabled. Native backup execution requires Linux PostgreSQL 16 tooling; the unified image packages it.
