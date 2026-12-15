# UI 1.0 consolidated application acceptance

Status: source adoption is substantially complete. Runtime acceptance has started against a production build and isolated PostgreSQL databases; UI 1.0 is **not accepted or merge-ready**. Current evidence and concrete failures are recorded below. Numbered foundation waves 0–6 are established. Lettered adoption is not a request to rebuild them.

This document is the executable handoff for authenticated application validation. Historical checkpoints and Wave A–E implementation details remain in [UI-1.0-RECONCILIATION.md](./UI-1.0-RECONCILIATION.md); the [todo backlog](./todo.md) owns unresolved functional, accessibility, and scalability work. Run the acceptance against the production-built frontend and the real API backed by an isolated disposable PostgreSQL database. `/dev/ui` and isolated fixtures are component evidence only.

## Prepared runtime

Prerequisites are Node.js 26, pnpm 11.24.0, Docker with PostgreSQL 16, Microsoft Edge (or `EDGE_PATH` pointing to Chromium-compatible Edge), and FFmpeg for generating decodable local audio/video. Keep an isolated local checkout and do not connect to personal or production data. The Compose project below creates its own PostgreSQL volume and uses a separate host port. Use an isolated storage root as well.

From the repository root in PowerShell:

```powershell
$env:POSTGRES_PORT = '55432'
docker compose -p feylore-ui10 -f compose.dev.yaml up -d --wait --wait-timeout 45 postgres
docker compose -p feylore-ui10 -f compose.dev.yaml exec -T postgres createdb -U feylore feylore_ui10

$env:DATABASE_URL = 'postgresql://feylore:feylore@127.0.0.1:55432/feylore_ui10'
$env:NODE_ENV = 'production'
$env:PORT = '3000'
$env:HOST = '127.0.0.1'
$env:APP_URL = 'http://localhost:3000'
$env:SEED_MODE = 'demo'
$env:STORAGE_ROOT = (Join-Path $PWD '.acceptance\storage')
$env:INGEST_ROOT = (Join-Path $PWD '.acceptance\ingest')
$secretBytes = [byte[]]::new(32)
[System.Security.Cryptography.RandomNumberGenerator]::Fill($secretBytes)
$env:SESSION_SECRET = [Convert]::ToBase64String($secretBytes)

pnpm db:migrate
pnpm build
```

After `pnpm build`, run `pnpm start` in the same PowerShell session so it retains the configured environment. If starting it in a separate terminal, reapply the same values, including the same `SESSION_SECRET`. Do not use the Vite server as the acceptance target. The built server serves `dist/web`, API routes, and health checks on port 3000. Complete first-run `/setup` using a local-only administrator account; demo data initializes after setup. The demo seed is metadata-only and does not provide playable tracks or artwork.

Readiness has a finite bound: poll `http://localhost:3000/health/ready` with a 2-second request timeout every 500 ms for at most 45 seconds. On timeout, retain the API log and report the last health response; do not proceed to screenshots. The browser script additionally checks `/health/ready`, the built asset shell, Edge startup, DevTools commands, login, and Home with bounded timeouts. Stop the server and remove only the named disposable Compose project/database after retaining evidence.

Run the current bounded smoke after setting local credentials (never put them in the command history or source):

```powershell
$env:FEYLORE_UI10_BROWSER_URL = 'http://localhost:3000'
$env:FEYLORE_UI10_EMAIL = '<local admin email>'
$env:FEYLORE_UI10_PASSWORD = '<local admin password>'
node scripts/verify-ui10-acceptance.mjs
```

It writes `tests/visual-baseline/ui10-closeout/` screenshots and a `smoke.json`. It verifies only production shell/Home authentication, Home-layout GET, desktop/mobile Home rendering, and horizontal overflow at 390, 768, 1024, 1280 and 1440 CSS pixels, including transitions in one browser session. It does not modify theme tokens, assert accessibility, visit domain pages, or constitute consolidated UI 1.0 acceptance. A passing smoke is not a passing route matrix.

### Deterministic media fixture preparation

Use fictional metadata and generated or independently licensed artwork; do not copy commercial cover art. The repository has three deterministic EPUB fixtures (`tests/fixtures/epub/plain.epub`, `with-toc.epub`, `with-media-overlays.epub`) and `tests/helpers/media-samples.ts`. That helper's default `fixture` MP3 is metadata/tag test data and is **not verified playable**. Its opt-in path encodes a two-second sine-wave MP3 with FFmpeg:

```powershell
pnpm exec tsx -e "import { writeMediaSample } from './tests/helpers/media-samples.ts'; await writeMediaSample('.acceptance/media', 'Feylore Acceptance Track', 'music', 'mp3')"
```

Use the resulting sample through existing import/ingestion and upload flows, then verify browser playback. For podcast acceptance, create/import a local episode using the same generated audio bytes and existing podcast workflows; do not add a module or bypass API authorization. Generate a distinct file per content record where deduplication would affect the workflow. Verify FFmpeg is installed and the generated MP3 decodes before interpreting a playback failure. The current Media Overlays EPUB contains placeholder audio bytes; it can verify parsing/display only, not successful synchronized audio playback. Until a valid locally generated SMIL/audio EPUB is available, record Media Overlays playback as unverified.

For repeatable visual captures, seed fictional artists, authors/narrators, albums, tracks, podcast shows/episodes, books/editions, series, films, seasons/episodes and user progress with square album/creator art plus portrait book/movie art. Use existing database/ingestion fixture paths and browser workflows; do not fabricate non-existent API capabilities. Keep this modest fixture set separate from 10k/100k stress data. No standalone image fixtures currently exist under `tests/fixtures`; generate simple local artwork or use rights-cleared assets and record their source.

## Production route review matrix

Review each route composition once per relevant shell, then spot-check route aliases and permission/module variants. For every applicable composition inspect populated, loading, empty, recoverable-error, unavailable/module-disabled, and permission-denied states. Record visual review, interaction evidence, and backend/API regression separately. Do not count a rendered page as behavioral acceptance.

| Composition family | Representative route compositions | Review and interaction coverage |
| --- | --- | --- |
| Auth and application shell | `/setup`, `/login`, `/`, global navigation/search, mobile navigation, persistent media player | Authentication, theme preference persistence, route transitions during playback, safe areas, shell/player/selection/dialog/menu stacking and focus return. |
| Books and reader | `/books/library`, authors/series/continue/recent/favorites, book detail tabs, `/read/book/:slug` | Search/filter/sort/pagination, selection and shelf drag, identity/representations, metadata/journal, reader navigation/progress and error/unavailable behavior. |
| Audiobooks and podcasts | audiobook browse/creators/series/history/detail; `/podcasts`, discover, show and episode; player/queue | Creator/layout and episode pagination, sequential chapter behavior vs episode behavior, successful local playback, queue, progress, secondary actions and mobile player coordination. |
| Music | `/music`, albums grid/list, artists grid/list/detail, genres, playlists/detail | Shared toolbar, filters/sort/page boundaries, selection, favorite/context menus, playlist actions, dense track rows, album queue and real playback. |
| Movies and TV | browse/genres/collections/person/detail; TV browse/show/season/episode/live/channel | Filters and cursor boundaries, artwork/identity, editions, favorite/rating, progress, playback settings/subtitles and episode navigation. |
| Shelves, Universes, Club Orders and TTRPG | shelves list/detail/editor, universes list/detail, Club-owned shared Order presentation within Club details, `/ttrpg` | Mixed supported work types, permissions/visibility, ordering, membership, drag/drop, pagination and empty/error/editor states. |
| Personal, social and calendar | profiles/stats, clubs and club sections, activity/ingest activity/notifications, goals/challenges, calendar, people, downloads | Privacy/permission boundaries, filters and date controls, mutations, progress, empty/error state, responsive dense tables/lists and keyboard actions. |
| Settings and administration | all `/settings/*`; `/admin` dashboard/status, library/storage/modules, ingestion/policies, metadata, operations/jobs, access, integrations, system | Admin/metadata permissions, confirmations, safe/destructive operations, persistence, operational recovery and error feedback. Test a non-admin separately to verify denial; navigation filtering is not the authorization test. |
| Placeholder and development surfaces | `/photos`, DEV-only `/dev/ui` and `/dev/playback` | `/photos` currently resolves to `PlaceholderPage`; exclude it from claims of implemented photo acceptance. DEV galleries are component verification only, not production page evidence. |

Other explicit route variants include imports/Add Content, `/search`, `/calendar`, `/downloads`, `/people/:slug`, legacy profile/admin redirects, and parameterized media details. Include route variants that change page composition (not every identifier). Administration metadata provider/aggregation layouts and module-gated routes should be covered for allowed and denied roles. Work Journal is Book-detail functionality, not the separate personal Journal V1 feature.

### Evidence plan

- Capture full-shell actual application pages (not isolated fixtures) at 1440×900 desktop and 390×844 mobile, allowing route-specific exceptions for responsive breakpoints.
- Cover dark, light and one distinct alternate theme using the user's persisted preference. Verify the theme setting survives reload; do not set CSS variables through DevTools and call that theme acceptance.
- Capture the production route families above with representative artwork/metadata; include album/artist grid and list, artist/album detail, podcast show/episode list, track/episode lists, persistent player/queue, and mobile player plus navigation/selection.
- Exercise pointer, keyboard and touch interactions where applicable: search, domain filters, sort, pagination, grid/list, selection, favorite, contextual menu, queue/play/pause/seek, player expand/collapse, navigation, dialogs, drag/drop and focus return.
- Verify cache invalidation after favorite/playlist/shelf mutations and account-switch isolation; use two isolated local accounts if configured.
- Keep screenshot paths, theme preference, viewport, account role, route and fixture seed/version in the evidence index. Compare against Home, Books browsing and Work detail references; label all generated captures post-migration.

## Home review — independent from domain adoption

Source inventory: `HomePage` has a data loading skeleton, recoverable load error, optional intro hero, lazy `HomeWidgetBoard`, recommendation slot and first-run welcome. The board uses the Feylore Widget Registry and React Grid Layout adapter, responsive column counts, edit/save/cancel/reset/add controls, density control, status indicators, and server-backed account-specific layout synchronization with legacy local migration. Registry entries include a unified Continue presentation over existing media-specific cards, recently added/finished, favorites, shelves, shortcuts, activity, upcoming and stats summary. Normal browsing uses transparent media sections; edit mode retains widget surfaces. Board and DataTable code-splitting boundaries are retained.

### Home stabilization checkpoint — 2026-12-14

The supplied historical Home mockup was used as a composition reference, not copied: current branding, navigation, theme architecture, widget registry and server-backed layout persistence remain. The populated default now starts with one cross-domain Continue rail, uses unframed media sections, and keeps Activity/Upcoming as contextual Home widgets in the desktop right column. Empty widgets remain absent, so no unsupported social activity, upcoming events, quotes or recommendations are fabricated. The first-run welcome remains available for the supported empty-library state; no large empty hero panel is shown for a populated library. Widget layout and visual appearance are separate concerns; no new appearance settings were added.

The diagnosed responsive defect was React Grid Layout receiving manually clamped layouts as column counts changed, leaving stale item widths after viewport transitions. Home now uses the established responsive RGL layout API, measures its container before mount, persists breakpoint layouts through the Feylore layout contract, stacks below desktop width and reflows content-dependent media heights to avoid overlap. Unit coverage checks stack derivation, persisted breakpoint layouts, legacy minimum-size migration and content-height reflow. Production authenticated Home screenshots were recaptured at desktop (1440×900) and mobile (390×844), with a production-browser horizontal-overflow pass at 390, 768, 1024, 1280 and 1440 px. The isolated demo database has representative records and deterministic locally generated portrait book and square audiobook covers attached through the normal authorized file endpoint. Current evidence is post-migration, synthetic-demo visual material; it is not a restoration of historical captures or full empty/populated, theme, keyboard, touch, widget-drag or accessibility acceptance.

Evidence: `tests/visual-baseline/ui10-closeout/home-desktop-current-theme.png`, `home-mobile-current-theme.png`, and `smoke.json`. Desktop and mobile preserve the current Feylore shell. The demo account has one supported Continue item and four recent works, with no populated Activity/Upcoming data; this sparse data is intentional and should not be padded with invented content. Visual review should decide whether to adjust density/width against the mockup before this checkpoint moves to other routes.

Remaining Home validation includes review of appearance in light and alternate themes, keyboard and touch layout editing, data-rich Activity/Upcoming composition, genuine media artwork, sparse first-run screenshot, and the existing functional/accessibility requirements listed below. Future Home design work may consider page-level background/artwork and independently configurable transparent/subtle/filled widget surfaces, but only after review of this corrected default composition.

## Bundle and collection review plan

The source-map-enabled production web build at this checkpoint measured the main entry at `1,922.82 kB` minified / `546.37 kB` gzip, within `0.04 kB` / `0.03 kB` gzip of the last no-map reading (`1,922.78 kB` / `546.34 kB`). Earlier Wave B baseline was `1,807.21 kB` / `512.47 kB`; the increase includes the established Query/Virtual adoption and later page work, so this comparison does not attribute all growth to those packages. The existing build reports the Vite >500 kB chunk warning and ineffective dynamic import of `fontCache.ts` because `FontSync.tsx` also imports it statically. Keep those warnings visible. Source-map analysis found the largest source groups in `app/pages` (762.5 KiB), `react-dom` (524.8 KiB), Solar icons (339.7 KiB), and `app/components` (194.5 KiB); route chunks remain emitted separately, including lazy Home board/DataTable/reader/admin chunks. TanStack Query and Virtual are present in separate groups and do not justify arbitrary chunk splitting by themselves. Do not split chunks manually merely to quiet warnings. For a future exact comparison, record commit, command, build output and whether maps were enabled.

Collection benchmark work is separate from visual adoption. Never infer measured speed from source inspection or browser screenshots. The plan and current source-level risks are consolidated in [todo.md — collection scalability](./todo.md). Benchmark representative 10k and 100k music tracks, plus large creator/album/episode collections, with bounded response page sizes. Record request count/payload bytes, server query count and duration, cold/warm initial page, filter/sort latency, cursor correctness under concurrent ingestion, mounted DOM rows, heap after repeated scrolling, focus/selection retention, and cache invalidation. Compare server query plans and per-item enrichment counts. Preserve full-collection queue/selection semantics without loading the full collection into the browse render path.

Source review already identifies risks in Books/Audiobooks materialization and per-item enrichment, album materialization, full Shelf membership resolution, TV detail episode enrichment, and unbounded series/journal subcollections; see the owning backlog for exact boundaries. These remain **unmeasured**. Do not fold their backend redesign into this UI closeout.

## Acceptance status and known V1 gaps

| Area | Preparation/source status | Executed result |
| --- | --- | --- |
| Shared foundations and Waves A–E | Established/source adoption substantially complete; see reconciliation matrix | Not equivalent to acceptance |
| Production browser harness | Bounded built-app shell/Home smoke | Production app readiness and authentication succeeded; Home desktop/mobile captured. Smoke correctly fails on measured horizontal overflow (desktop `main` 1209/1280px; mobile 390/645px). |
| Route/theme screenshot matrix | Routes and representative capture plan prepared | Authenticated shell screenshots captured for album and artist browse in one theme; full matrix, details, alternate themes and podcast routes remain outstanding. |
| Playback and local media | Deterministic codec-independent MP3 uploaded through `/add` and upload queued | Browser confirmed authenticated upload status, but no successful player playback was demonstrated. The short silent fixture is not a substitute for a decodable audio fixture. |
| Database pagination/authorization | Separate disposable UI and test databases created and migrated | Music and Podcast API integration partition: 9 passed, 0 skipped, including bounded pagination coverage. Large-library measurements remain outstanding. |
| Large-library measurements | Workload plan documented | Not measured; source risks remain separate |
| Accessibility and functional behavior | Retained gaps are linked in backlog | Not accepted or fully verified |

The V1 backlog remains authoritative. Known examples requiring their owning work: end-to-end reader/Media Overlay behavior is still incomplete despite route and EPUB code, the separate personal Journal is not implemented by Book Journal, `/photos` is a placeholder, and admin dashboard/status pages have documented placeholder/limited status. Do not turn those into visual acceptance claims or create placeholder functionality for this UI checkpoint.

### Local stabilization checks — 2026-12-14

These checks validate source/build quality only; they are not authenticated app acceptance:

| Check | Result |
| --- | --- |
| Web TypeScript (`node node_modules/typescript/bin/tsc -p tsconfig.json --noEmit`) | Passed |
| Server TypeScript (`node node_modules/typescript/bin/tsc -p tsconfig.server.json --noEmit`) | Passed |
| Unit tests (`node node_modules/vitest/vitest.mjs run --config vitest.unit.config.ts --reporter=default`) | Passed: 103 files, 638 tests |
| ESLint (`node node_modules/eslint/bin/eslint.js .`) | Passed with 0 errors and 15 existing warnings |
| Changed-file Prettier checks on the five committed files | Passed |
| `git diff --check` | Passed |
| Production web (`node node_modules/vite/bin/vite.js build --configLoader native --sourcemap`) | Passed; existing large-chunk and ineffective `fontCache.ts` dynamic-import warnings remain |
| Production server (`node node_modules/typescript/bin/tsc -p tsconfig.server.json`) | Passed |
| `pnpm` wrapper | Could not start: pnpm store operation lock returned `ERR_PNPM_STORE_DIR_OPEN_OPERATION_LOCK` / access denied; installed underlying tools were invoked directly |
| Unit/Vite default config loading in restricted sandbox | Initial run hit Windows `spawn EPERM`; rerun of unit suite with reviewed spawn permission passed. Vite build passed with native config loader |
| Changed-file format wrapper (`scripts/check-format-changed.mjs`) | Restricted run hit `spawn EPERM` from its Git child; reviewed rerun passed for the pending acceptance document. Direct Prettier check on all five committed files also passed |
| DB-backed pagination/authorization | Music/Podcast partition rerun after Docker became available: 9 passed, 0 skipped |
| Authenticated production browser | Home smoke and album/artist captures run; Home strict overflow check fails. Full route/theme matrix remains open. |
| Playback, comprehensive accessibility and large-library benchmarks | Not verified/measured; remain open. |

### Runtime recovery evidence — 2026-12-14

- Docker Desktop was available for this run. An isolated Compose project (`feylore-ui10`) hosted PostgreSQL 16 on port 55432 with separate `feylore_ui10` and `feylore_ui10_test` databases. Both were migrated. No production or personal database was used.
- Vite preview is no longer the preferred acceptance path. The production server served the built frontend and API together; `/health/ready` returned 200 and a first administrator authenticated in Edge. This avoids the stalled development optimizer path. The bounded smoke still has its 15-second checks and writes screenshots/report before returning a visual failure.
- Production browser traffic exposed the global rate limiter counting static shell requests against the API budget, causing authentication/session endpoints to return 429. The limiter now exempts non-API GET/HEAD requests; API rate limit remains 200/minute. The focused regression verifies 205 health GET requests do not consume the API budget. `tests/music-api.test.ts` and `tests/podcasts-api.test.ts` passed: 9 tests, 0 skipped.
- The authenticated Home captures are post-migration references, not accepted design references. `tests/visual-baseline/ui10-closeout/smoke.json` records the failure and measured React Grid Layout item widths: desktop `main` 1209px client / 1280px scroll; mobile 390px / 645px. The mobile widget item measured 629px wide. CSS `overflow:hidden` would conceal content, so no speculative clipping fix was applied. Owning Home responsive layout work must correct and revalidate this.
- Additional authenticated production captures were made for `/music/albums` and `/music/artists` under the default dark theme. Album showed the seeded “Evening Windows” metadata; artist showed “The Paper Lanterns”. They are preliminary post-migration references only. Podcast capture must use `/audiobooks/podcasts`; a mistaken `/podcasts` path resolved to Home and is not podcast evidence. Screenshots are in the ignored `tests/visual-baseline/ui10-closeout/` directory and are not committed.
- The deterministic MP3 could be generated directly from the existing builder, but the normal `tsx` helper process hit Windows `spawn EPERM`. Authenticated `/add` upload reached the success status. The fixture was not verified as decodable/playable, so playback, seek, pause/resume, queue, podcast episode playback and persistent player coordination remain **unverified**. FFmpeg was unavailable. Browser startup also required the reviewed process permission path; no authentication or authorization was weakened.
- No large-library benchmark was run. Collection rendering, memory, request/payload counts, query counts and mutation invalidation are not measured by these correctness tests.

### Required next acceptance work

Resolve and browser-verify Home grid responsive sizing. Then capture the complete route/theme/viewport matrix with representative artwork, exercise browsing and playback interactions using a decodable local media fixture, and run representative 10k/100k library benchmarks. Keep Wave A validation gaps and all domain-specific functional/accessibility gaps open until demonstrated. The smoke and focused API partition do not constitute consolidated UI 1.0 acceptance.

No source-level performance risk is described as a measurement. Bundle and UI browser evidence are distinguished above.

## Run order when the environment is available

1. Provision the disposable database/storage and confirm bounded `/health/ready` readiness.
2. Apply migrations, build production assets, start the built application, create the local admin and a least-privilege account, then seed fictional metadata and legally suitable art.
3. Run the bounded shell/Home smoke and retain logs/report/screenshots.
4. Execute the route/evidence matrix with successful local audio playback and real pointer/keyboard/touch interactions. Capture accessibility-tree and screen-reader findings separately from the script's smoke checks.
5. Run relevant DB-backed pagination/authorization suites against `TEST_DATABASE_URL` on the disposable test instance, then perform collection benchmarks as an explicitly separate workload.
6. Update the owning backlogs with pass/fail/unverified per behavior. A failed prerequisite is an environment blocker, not a pass. Do not declare UI 1.0 accepted until all required evidence and retained Wave A acceptance gaps are resolved or explicitly dispositioned.

For the existing integration-test harness, create a separate disposable database whose name contains the underscore-delimited word `test`; do not point it at the UI fixture database:

```powershell
docker compose -p feylore-ui10 -f compose.dev.yaml exec -T postgres createdb -U feylore feylore_ui10_test
$env:TEST_DATABASE_URL = 'postgresql://feylore:feylore@127.0.0.1:55432/feylore_ui10_test'
$env:DATABASE_URL = $env:TEST_DATABASE_URL
pnpm db:migrate
pnpm test:integration:api
```

The integration harness creates fresh run-owned database clones and requires database-creation privileges. Run API/database tests separately from the production UI database and retain the actual test summary, including failures/skips. See [DEVELOPMENT.md](./DEVELOPMENT.md#testing) for isolation behavior and partitions.
