# Feylore Development Guide

## Prerequisites

- **Node.js 26 LTS** required
- **pnpm 11.24.0**, as pinned in `package.json`
- **Docker** (for PostgreSQL)
- **Git**

## Quick start

```bash
pnpm install
cp .env.example .env
docker compose -f docker-compose.dev.yml up -d
pnpm db:migrate
pnpm db:seed
pnpm dev
```

Open http://localhost:5173 (Vite dev proxy to API on 3000).

First visit: `/setup` creates the initial Admin user when no users exist.

## Environment variables

| Variable         | Required   | Description                                |
| ---------------- | ---------- | ------------------------------------------ |
| `DATABASE_URL`   | Yes        | PostgreSQL connection string               |
| `SESSION_SECRET` | Yes (prod) | Pepper for session token hashing           |
| `NODE_ENV`       | No         | `development` \| `production` \| `test`    |
| `PORT`           | No         | API port (default 3000)                    |
| `HOST`           | No         | Bind address (default 0.0.0.0)             |
| `STORAGE_ROOT`   | Yes        | Default managed storage root (server-only) |
| `INGEST_ROOT`    | No         | Filesystem ingest root (e.g. `./ingest`)   |
| `LIBRARY_BOOKS_ROOT` | No     | Books library mount (e.g. `./library/books`) |
| `MAX_UPLOAD_BYTES` | No       | Browser upload size limit (default 500MB)  |
| `MAX_UPLOAD_FILES` | No       | Browser upload file count limit (default 10) |
| `INGEST_STABILITY_MS` | No | Minimum stable observation interval (default 2000ms) |
| `INGEST_RECONCILE_MS` | No | Watched intake reconciliation interval (default 60000ms) |
| `INGEST_ARCHIVE_MAX_BYTES` | No | Maximum compressed EPUB size (default 512MiB) |
| `INGEST_ARCHIVE_MAX_EXPANDED_BYTES` | No | Maximum total expanded EPUB bytes (default 1GiB) |
| `INGEST_ARCHIVE_MAX_ENTRIES` | No | Maximum ZIP directory entries (default 10000) |
| `INGEST_ARCHIVE_MAX_DEPTH` | No | Maximum entry path depth (default 16); nested archives are rejected |
| `INGEST_TEMP_MAX_BYTES` | No | Shared durable extraction reservation ceiling (default 2GiB) |
| `APP_URL`        | No         | Public URL for CSRF/origin checks          |
| `AUTH_*` / `OIDC_*` | No      | Authentication methods; see [AUTHENTICATION.md](./AUTHENTICATION.md) |
| `SMTP_*`         | No         | Optional email for password reset          |

Secrets are never logged. Production requires strong `SESSION_SECRET`.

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
docker compose -f docker-compose.dev.yml up -d
pnpm db:migrate
pnpm test
pnpm test:watch
```

Tests use a real PostgreSQL database (`DATABASE_URL` or test default).

## Quality gates

```bash
pnpm typecheck
pnpm lint
pnpm format:check
pnpm build
pnpm test
```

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

| Path | Purpose |
| ---- | ------- |
| `./ingest` | Default ingest root (`INGEST_ROOT`) — drop files here for watcher pickup |
| `./library/books` | Default Books library mount (`LIBRARY_BOOKS_ROOT`) |

`pnpm dev` starts the API, Vite, and ingest worker (watcher + job handlers). Browser upload uses multipart `POST /api/v1/ingest/upload`; limits are config-only (`MAX_UPLOAD_BYTES`, `MAX_UPLOAD_FILES`).

Enabled watched roots require explicit `ownerUserId` and `defaultLibraryId`; roots provisioned only from environment paths remain inactive for discovery until ownership is configured. The owner must retain import permission and the destination must remain enabled and managed. New watched roots cannot overlap. Existing overlapping roots are reconciled by canonical source observations; conflicting ownership or destinations are rejected. Library scans remain separate from managed intake. Browser parts stream to generated names, with byte/count limits applied by the multipart parser and storage writer. Earlier accepted parts retain their durable items if a later part is rejected.

Books processing policy exposes `identityHashing` (`full`, `on-demand`, `disabled`) and `duplicateHandling` (`reuse`, `review`, `keep`). These control identity matching. Mandatory SHA-256 transfer/archive integrity evidence remains enabled independently. Only the intake owner's holdings participate in matching. Validated ISBNs identify editions; weak metadata matches require review. Import does not overwrite existing canonical metadata.

## Branches and validation

Use feature or fix branches for individual changes and open integration pull requests against `develop`. `develop` is the integration branch; `main` is reserved for release-ready code. Stable releases are created only by stable version tags on commits belonging to `main`.

CI validates pull requests targeting `develop`, and can also be dispatched or called by other workflows. Nightly builds run on a schedule from `develop` or by manual dispatch; stable releases use the release workflow. Routine local work should use targeted tests; integration pull requests and stable releases require full application validation. Docker and multi-architecture release checks belong to distribution workflows, not routine local development.

Recommended GitHub branch protection (repository settings, not enforced by this document): require pull requests and review for `develop` and `main`; require the CI validation check on `develop`, require up-to-date branches or a merge queue, restrict direct pushes and force pushes, and prevent deletion. For `main`, require a reviewed promotion from `develop` and a required full validation check appropriate to that promotion. CI currently triggers automatically only for PRs targeting `develop`; configure a separate required validation mechanism for `main` before making it a required check there. Restrict stable tag creation to authorized maintainers and require signed commits or tags if the project adopts signing.
