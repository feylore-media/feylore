# UI 1.0 consolidated application acceptance

Status: source adoption is substantially complete. Runtime acceptance has started against a production build and isolated PostgreSQL databases; UI 1.0 is **not accepted or merge-ready**. Current evidence and concrete failures are recorded below. Numbered foundation waves 0–6 are established. Lettered adoption is not a request to rebuild them.

This document is the executable handoff for authenticated application validation. Historical checkpoints and Wave A–E implementation details remain in [UI-1.0-RECONCILIATION.md](./UI-1.0-RECONCILIATION.md); the [todo backlog](./todo.md) owns unresolved functional, accessibility, and scalability work. Run the acceptance against the production-built frontend and the real API backed by an isolated disposable PostgreSQL database. `/dev/ui` and isolated fixtures are component evidence only.

## Current acceptance order — 2026-12-15

Home is deferred until the final cross-domain integration review. Its responsive overflow correction is provisionally accepted, but visual and functional acceptance remains open. The Comfortable/Compact Home density control is retired. No grid-scale preference has been added; evaluate a bounded 90–110% range in 5% steps only during final Home review, and preserve legacy layout compatibility if that work proceeds. The active module sequence is Books/Audiobooks (this checkpoint), Music/Podcasts, Movies/TV, Shelves/Universes/TTRPG, personal/social, Settings/Administration, then Home. Preserve all previous Wave A validation gaps until each is verified.

## Books and Audiobooks acceptance closure — 2026-12-15

The user provisionally accepts the centered reader composition and demonstrated core reading, audiobook playback/completion and Media Overlay functionality. This closure addresses the two recorded functional blockers and targeted reader/player findings. New presentation remains for final Books/Audiobooks review. Home is deferred; Music/Podcasts has not begun; UI 1.0 remains unaccepted.

| Area | Current implementation and observed evidence | Assessment |
| --- | --- | --- |
| Embedded chapters | MP4 chapter extraction now uses the runtime's existing FFprobe with file-only protocols, external data references disabled, abort signal, 20s timeout, 2MiB output limit and 10,000-chapter limit. Eleven real files (ten ordinary-layout M4Bs plus fast-start variant) expose all 22 ordered chapters with duration-bounded ends. Existing metadata reprocessing refreshes technical chapters on the same authorized File/Work; it does not replace user metadata or device chapter overrides. | Specific extraction blocker resolved; broader format compatibility remains with ingestion. |
| Bootstrap recovery | Auth, setup and instance requests use bounded single-flight retries with cancellation and 10s request timeouts. Auth distinguishes 401 expiry, 403 denial, 429 cooldown, network failure and temporary server failure; transient errors preserve account state and show recovery. Retry-After seconds/HTTP dates are retained. Long cooldowns return an error rather than wait indefinitely or retry early. Explicit account changes cancel the flight and invalidate account queries as before. | Specific transient-logout blocker resolved. Production limits and authorization are unchanged. |
| Reader | Visible Readium passage decorations track actual SMIL audio, persist during pause, resume at the same audio position and move with segment navigation. Enabled/disabled page controls, keyboard activation, selected settings and independent light/dark/sepia icon colors are checked. Measured icon/background contrast is 14.20:1 dark, 16.29:1 light and 11.92:1 sepia. | Targeted functional/presentation checks pass; broader shared AT acceptance remains open. |
| Apparent clipping | The historical Frankenstein fixture literally ended mid-word because preparation used `text.slice(0, 240)`. Its first excerpt also contained credits. Preparation now selects complete narrative passages. A separate 19.18s synchronized publication was imported through the supported API; the old fixture/media remain intact. Default typography shows its final character, and at 200% mobile text the final character is reachable by pagination within the iframe. | Fixture defect corrected; no publication-wide CSS override or new reader engine. |
| Audio presentation | Existing shared Dialog and Disclosure surfaces provide modal focus containment/return and secondary chapters/editing, speed/sleep/volume and queue controls. Artwork, title, actual creator/narrator, current chapter, timeline and Solar playback controls lead the expanded player. The mobile persistent row measures 390×61px at y=711 in a 390×844 viewport, with discreet progress, 44px primary controls and navigation clearance. | Targeted keyboard, focus and containment evidence passes; final visual review pending. |

Bootstrap browser failures are deterministic transport injections into the actual production-built app after real authentication; subsequent recovery uses real authorized responses. They are failure-state regression evidence, not substitutes for media-page evidence. Measured cases: 403/429/401 make one auth request each; 503/network make three bounded attempts. The successful cooldown case waits about 1.02s for Retry-After. Its four total `/auth/me` requests include two mandatory appearance account checks after the two bootstrap attempts; setup makes two failure/recovery requests plus one account-remount request. Appearance identity checks were preserved. Early harness runs incorrectly required an exact heading without its count and mixed prior-document account checks into the next case; final cases own separate browser documents and retain strict counters.

Evidence/reproduction: `scripts/acceptance/verify-m4b-chapters.mjs`, `books-audio-closure-checks.mjs`, `bootstrap-recovery-checks.mjs` and `reader-closure-checks.mjs`. JSON reports and actual screenshots are under ignored `tests/visual-baseline/ui10-books-audiobooks/closure-*`. Reprocessing uses the retained original upload identities. Corrected source passages, installed-voice metadata and media are separate in `.acceptance/books-audiobooks/reader-closure-audio/`; prepare with `FEYLORE_AUDIO_FIXTURE_IDS=84` and `FEYLORE_AUDIO_FIXTURE_ROOT` set to that directory, then narrate, encode and build the overlay. This does not replace the populated library or the separate scalability fixtures.

Final authentication evidence also signs into the actual review-member account after the expiry case: profile/account marker match that member, and reprocessing the administrator's item returns 403. The auth provider clears a previous account's profile when an explicit new user is supplied; late aborted responses cannot repopulate it. Query scopes and permission isolation remain covered by their existing regressions. No authentication response is retained in a shared success cache.

The expanded player is captured with the full shell on desktop and at mobile size in light/dark. Chapter transport applies to Audiobooks; Music/Podcast queue transport retains its existing semantics. Empty chapter sections stay hidden for sources without chapter capabilities. No playback model, engine, live-state owner or Media Session integration was replaced. Primary mobile controls remain 44px; the modal contains twelve successive Tab moves and returns focus to Expand on Escape.

### Closure validation record

| Actual command/check | Result |
| --- | --- |
| `node node_modules/vitest/vitest.mjs run --config vitest.unit.web.config.ts tests/web/bootstrap-recovery.test.ts tests/web/playback-personal-chapters.test.ts tests/web/playback-engine.test.ts tests/web/playback-media-session.test.ts tests/web/query-state.test.ts tests/web/playback-progress-flush.test.ts` | 6 files / 36 tests pass, including stale aborted-account responses and cooldown deduplication. Node's existing experimental localStorage warning remains. |
| `node node_modules/vitest/vitest.mjs run --config vitest.unit.server.config.ts tests/mp4-chapters.test.ts tests/reader-security-policy.test.ts tests/epub-opf-extractor.test.ts` | 3 files / 11 tests pass. |
| `node node_modules/vitest/vitest.mjs run --config vitest.integration.config.ts tests/playback-api.test.ts tests/audiobooks-api.test.ts tests/audiobooks-playback-progress.test.ts tests/ingest-identity-resolution.test.ts` | 4 files / 17 tests pass with explicit isolated `TEST_DATABASE_URL` (`feylore_ui10_test`). |
| `node scripts/acceptance/verify-m4b-chapters.mjs` | 11 actual files / 22 chapters; both MP4 layouts and end boundaries pass with the final FFprobe flags. |
| `node scripts/acceptance/books-audio-closure-checks.mjs` | Ten metadata jobs complete through the API; all Work/File IDs match before/after. Embedded navigation, personal overrides, native speed, focus containment/return and mobile dimensions pass. `--player-only` with `FEYLORE_UI10_APPEARANCE=dark` supplies separate dark references. |
| `node scripts/acceptance/bootstrap-recovery-checks.mjs` | All failure classes, cooldown/manual retry suppression, real recovery, account switch and foreign-reprocessing denial pass. Transport fixtures are explicitly distinguished above. |
| `node scripts/acceptance/reader-closure-checks.mjs` | Actual passage decorations, pause/resume without a new Audio, next/previous segment, enabled/disabled/focus/selected states, independent appearance contrast, default and enlarged final-character visibility pass; no page errors. |
| `npm run typecheck`; targeted ESLint over changed TS/TSX/MJS; `npm run format:check`; `git diff --check`; `npm run build` | Typechecks, formatting/diff checks and builds pass. Targeted lint has zero errors and six pre-existing Fast Refresh export warnings in `instance-context.tsx`. Existing chunk-size, ineffective font-cache import and occasional PWA build-timing warnings remain. No full-suite/CI result is claimed. |

Harness corrections are preserved rather than concealed: a single-title PowerShell JSON pipeline emitted an object instead of an array; narration now preserves the array shape. Personal chapter rename is tested with the existing Rename action rather than attempting to add a duplicate boundary. Reprocessing identity verification uses canonical slug routes and compares real representation File IDs, not a nonexistent `fileId` field on the public intake summary. No assertions, security settings or production limits were weakened to obtain passing evidence.

### Consolidated checks still open

- [ ] Final Books/Audiobooks visual review of the corrected player and reader references.
- [ ] Shared screen-reader/assistive-technology acceptance, real touch shelf drag/drop and broader keyboard collection coverage across modules.
- [ ] A distinct alternate application-theme pass once a production palette is registered under Themes 1.0. Reader sepia is independently verified and is not whole-application alternate-theme evidence.
- [ ] Broader publisher/fixed-layout/scrolling compatibility, precise long-publication positions, reading occurrences and Journal workflows under their owning backlogs.
- [ ] Production-scale collection benchmarks and bundle optimization under their existing workstreams; existing chunk-size and ineffective font-cache import warnings remain visible.

## Earlier reader recovery results — 2026-12-15

### Final targeted checkpoint — 2026-12-15

The user provisionally accepts the core EPUB reading/audiobook playback demonstrations and the populated desktop Books grid. This pass continues targeted acceptance; it does not accept the whole module or UI 1.0. Home remains deferred and Music/Podcasts has not begun.

| Assessment | Current evidence | Remaining disposition |
| --- | --- | --- |
| Component adoption | Existing shared toolbar/dialogs, WorkIdentity, reader, player, semantic theme tokens and Solar registry retained. Mobile browsing now has full-width search and one compact action row, with complete sorting/ownership labels in the shared dialog. Desktop handles reveal on hover/focus; touch handles remain visible. | Provisionally established; actual touch shelf dragging and assistive-technology acceptance are still open. |
| Books functionality | Supported APIs verify independent MOBI/EPUB representations, shelf assignment/removal/re-assignment, physical holding and paperback copy. Actual mobile UI verifies search, sort and selection with 390/390 client/scroll width. Reading, bookmarks, annotations and progress evidence is retained. | Core functionality provisional. Broader facets, series and occurrence/Journal workflows remain separately owned acceptance work. |
| Audiobook functionality | Ten distinct two-part narrated excerpts are retained with source artwork and actual installed voice metadata; together with the existing recording and metadata-only demo the browse response contains 12 Works. Completion persists `completed: true` with duration while resetting position for replay. Personal chapter creation, second-chapter seek and previous/next controls pass in the real player. | Embedded chapter extraction is a release blocker: the current music-metadata parser loses MP4 chapter tracks for the generated standard-layout files, and a fast-start diagnostic file exposes only one of two entries. Personal chapter tests are explicitly separate and do not close this deficiency. |
| Reader and overlays | Independent appearance, centered viewport, margins, Work/chapter context and accessible controls are implemented. A real AAC-backed SMIL publication plays through authenticated endpoints. Standard `alternate` serialization and normalized overlay URLs corrected capability detection; segment anchors retain fragments. | Broader layout/publisher coverage, exact long-publication positions and full AT/touch checks remain open. |
| Visual acceptance | Actual populated audio grid/list/detail and Book detail references are captured at desktop/mobile in light/dark. Reader has its supported sepia appearance and 200% text reference. Short recordings display seconds instead of misleading `0m`; completion uses its domain flag and metadata-only cards show a detail cue. | Ready for targeted visual review, not declared accepted. No distinct alternate application palette is registered in this production build; reader sepia is not a substitute for a whole-application alternate-theme pass. |

Security: the effective policy and SPA scope are documented in [READER.md](./READER.md#production-frame-policy--verified-2026-12-15). Only local blob frame/style/media allowances were added; script restrictions, authorization and CSRF remain enforced. Inspection also demonstrated that audiobook detail returned storage fields beyond its public file contract. This was corrected to return only the declared public fields, with a new database-backed API regression; no storage paths or location IDs should appear in the final detail response.

Acceptance scripts and evidence: `books-library-final-checks.mjs`, `books-audio-final-checks.mjs` and `books-audio-final-evidence.mjs` under `scripts/acceptance/`; reports/screenshots under ignored `tests/visual-baseline/ui10-books-audiobooks/final-*`. Curated audiobook source text, installed-voice descriptions, duration/chapter boundaries and real encoded media remain in `.acceptance/books-audiobooks/curated-audio/`. These are explicitly labelled synthesized public-domain excerpts, not complete commercial or human-narrated editions. Reproduce with `prepare-audiobook-excerpts.mjs`, `narrate-audiobook-excerpts.ps1`, the existing validation image's FFmpeg via `encode-audiobook-excerpts.mjs`, then `upload-curated-audio.mjs` with an explicit authorized audiobook destination. The original imports sent to Add Media's default Books destination remain classification-review records; no guard was bypassed to publish them.

Execution limitations are retained: rapid full-document captures exhausted the existing API budget and reached sign-in fallback when bootstrap/auth returned 429. No rate limits were increased. Final capture uses the ordinary SPA navigation lifecycle and bounded pacing. Transient bootstrap/auth handling remains a separately owned functional issue, not evidence of a bad password or a lost database. Database testing initially exposed an identity-test race between terminal item state and active job-lease release; the test now waits for lease release, retaining all assertions and the production recovery guard.

The final player capture adds populated persistent/expanded mobile references (`final-player-*-mobile.png`). A capture rerun initially checked audio stop immediately after the return press, before React route cleanup; the check now waits at most three seconds for both frame removal and paused native audio, then retains the original assertion. Shared expanded-player text controls and overall density remain subject to visual review; successful native playback does not accept their presentation.

Repeated rapid reruns also reproduced HTTP 429 during Media Overlay loading (`Rate limit exceeded, retry in 3 seconds`), correctly surfacing the read-along error instead of claiming playback. Preserve that operational failure alongside the paced successful run; request budgets were not changed. Avoid treating burst capture workloads as ordinary-session lifecycle measurements.

Final collection evidence loads three bounded pages through the actual Load more control, crosses the 100-item virtualization threshold, and measures 30 mounted virtual items. The focused artwork link remains focused when scrolled offscreen. This is a rendering/focus check against the separate deterministic collection, not a production-scale backend benchmark. The final light/dark matrix includes populated audiobook grid/list/Work detail and Book detail at desktop/mobile; existing curated Books browse references remain the ordinary-library evidence.

The enlarged-text browser check exposed two real reader defects: persisted percentage sizes were passed to Readium as scale factors, and switching away from dark appearance retained light text. The adapter now converts percentages to scale factors and explicitly supplies each supported appearance's foreground/background. Measured glyph height increases from 15px at 80% to 36px at 200%; sepia, dark and light foregrounds are verified in the rendered publication. Keyboard page activation also failed while pointer navigation worked. Reader controls now use the existing React Aria press behavior; keyboard and pointer Next page advance the actual iframe by 390px per page at 200%. `reader-presentation-acceptance.mjs` asserts viewport movement rather than relying on the coarse spine percentage, which can remain 50% within a chapter.

Validation for this targeted pass: CSP/OPF unit tests pass (2 files, 9 tests); playback/progress/personal-chapter/media-session/query-state tests pass (5 files, 30 tests). The initial seven-file database run passed 43 tests and failed the identity lease-timing case; its focused rerun passes after waiting for the lease, and the extended audiobook API file passes all 6 tests including the public-file regression. Production reader security/lifecycle, real audiobook completion/personal chapters, playable SMIL overlay, shelf/physical ownership and responsive collection scripts pass. Typechecks, targeted lint, changed-file formatting and production builds are recorded separately from the browser evidence; no full-suite result is implied. Existing large-chunk and ineffective `fontCache.ts` import warnings remain visible.

Final command record:

| Command | Observed result |
| --- | --- |
| `node node_modules/vitest/vitest.mjs run --config vitest.unit.server.config.ts tests/reader-security-policy.test.ts tests/epub-opf-extractor.test.ts` | 2 files / 9 tests pass. |
| `node node_modules/vitest/vitest.mjs run --config vitest.integration.config.ts tests/audiobooks-api.test.ts tests/epub-publication.test.ts tests/ingest-identity-resolution.test.ts` | 3 files / 12 tests pass together, using explicit isolated `TEST_DATABASE_URL` (`feylore_ui10_test`). |
| `node scripts/acceptance/reader-presentation-acceptance.mjs` | Real glyph enlargement, appearance switching, keyboard settings and keyboard/pointer pagination pass. |
| `node scripts/acceptance/reader-production-acceptance.mjs` | Nine publication requests across three opens, no added requests during 70 seconds, no page errors; bookmarks/annotations/resume/cleanup and hostile-content/anonymous-access checks pass. |
| `node scripts/acceptance/books-audio-final-checks.mjs` | Actual audiobook chapter/completion and native Media Overlay playback checks pass; no page errors. |
| `npm run typecheck`; targeted `node node_modules/eslint/bin/eslint.js` over changed TS/TSX/MJS files | Pass; full lint/full test suites are not claimed. |
| `npm run format:check`; `git diff --check` | Pass. Formatting initially encounters sandbox `spawnSync git EPERM`; the same supported check passes with local process permission. |
| `npm run build` | Frontend and server pass; existing bundle warnings retained. |

Disposition: embedded chapter extraction and transient auth/bootstrap failures remain release blockers under ingestion/auth ownership. The public-file disclosure is corrected, with regression coverage. Alternative production palette coverage and full AT/touch checks are explicitly unverified; theme registration belongs to Themes 1.0, not this checkpoint. Production-scale collection benchmarking remains in the collection scalability workstream. Broader reading occurrence/Journal semantics and publisher compatibility remain owning Reader/Reading Progress work. Stop after this Books/Audiobooks batch for review.

### Earlier recovery evidence (superseded by the targeted results above)

This checkpoint supersedes the historical CSP-blocked reader results below. Ordinary readable EPUB content now renders in authenticated production Edge: both the retained two-chapter fixture and the full Gutenberg EPUB were visibly opened. `frame-src` adds `blob:` and `style-src` adds `blob:`; Helmet script/eval/event restrictions are unchanged. Readium iframe sizing was also missing and is now supplied by the existing reader viewport. The SPA-wide policy implications and publication trust boundary are documented in [READER.md](./READER.md#production-frame-policy--verified-2026-12-15).

Browser execution exposed and corrected missing resume spine positions, TOC paths losing their directory, lost TOC fragments, stale locator reporting after navigation, and toolbar/panel clicks hiding controls. The prior initial-position and stable presence callback fixes remain. `scripts/acceptance/reader-production-acceptance.mjs` verifies actual text, chapter-two TOC navigation, bookmark persistence, dark reading preferences and keyboard font-size changes without reloading publication resources, Highlight creation and annotation navigation, a 70-second session without extra publication requests, reload opening, and frame removal on exit. Security fixtures check hostile scripts/events/external beacon denial and anonymous manifest access. The ordinary two-chapter open uses three publication requests; reload and the isolated security case are separate opens. No rate limit was raised.

Retained Gutenberg ingestion was resolved through Ingest Activity's explicit dialog. Its item `01a27884-cbd6-7b8e-8e56-35516c0ecbd6` is `completed`, terminal state null, publication `published`; the decision records actor/timestamp and selects Work `os3k75`. It adds a new expression/manifestation/EPUB representation while preserving that Work's original MOBI and leaving separate Work `zgf0m0` intact. Same displayed title was not used to merge the two Work chains. The full recovered publication renders with four initial publication requests. Confirmation and actual reader evidence are under ignored `tests/visual-baseline/ui10-books-audiobooks/identity-confirmation.png` and `gutenberg-reader-current.{png,json}`.

The review member now owns 24 additional distinct Gutenberg EPUBs through three bounded Add Media batches, for 27 Books total. The 105 generated administrator fixtures remain separate. Provenance, source rights checks, checksums and upload/cover reports are retained under `.acceptance/books-audiobooks/curated-books/`; all 24 cover adoptions returned HTTP 200 through the authorized metadata API. Preparation/import/artwork scripts are in `scripts/acceptance/`. This does not yet fulfill the requested 10–15 distinct Audiobooks or the full series, ownership and user-state matrix. A small shared-toolbar spacing/select-width correction follows the demonstrated wrapping on the populated page; no new toolbar component was created.

Current screenshots: `reader-readable-desktop.png`, `reader-readable-desktop-dark.png`, `reader-readable-mobile.png`, `curated-books-artwork-desktop.png` and `curated-books-artwork-mobile.png`. `reader-production-report.json` distinguishes actual reading from the isolated hostile-response fixture. Component adoption remains provisional; Books/Audiobooks functional and visual acceptance remains partial. Further audiobook corpus/persistence, player/detail, shelf/physical ownership, pagination/virtual-focus and accessibility work remains open. The EPUBs used here contain no playable Media Overlays; the existing unit fixture's placeholder audio is not a valid playback fixture, so synchronized overlay playback still needs a valid SMIL+decodable-audio publication. No overlay playback is claimed.

Audiobook recovery: the real retained M4B played, was sought to 45 seconds, paused around 51 seconds, and resumed around 53 seconds after full reload. The expanded player's speed control set actual native `playbackRate` to 1.25. The speed/sleep selects now have explicit accessible names. Browser inspection found the mobile fixed player lacked a right edge and shrank to 312px; it now measures x=0, width=390px, bottom=772px at 390×844, clearing the bottom navigation. The native seek control uses the semantic theme accent, and compact play/close actions reuse Solar icons. `scripts/acceptance/audiobook-production-acceptance.mjs` observes native Audio objects without replacing their playback behavior; report/screenshots are `audio-resume-report.json`, `audio-resume-expanded.png`, `audio-resume-mobile.png`. Multi-chapter transitions/completion, a representative 10–15-title audiobook corpus and remaining detail/player visual work remain open.

Validation: focused CSP/OPF unit tests passed (2 files, 9 tests); isolated PostgreSQL reader progress/bookmark/publication/identity tests passed (4 files, 11 tests); targeted playback engine/progress-flush/visibility/media-session unit tests passed (4 files, 24 tests). Current web/server builds pass with the retained chunk-size and ineffective `fontCache.ts` import warnings. Targeted lint and web typecheck pass. Playback tests also emit Node's localStorage experimental warning. No full-suite result is implied. Books mobile containment measured 390px client / 390px scroll; the populated desktop toolbar now keeps More filters on its primary row. These measurements do not replace broader accessibility or visual acceptance.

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

pnpm install --frozen-lockfile
pnpm db:migrate
pnpm build
```

After `pnpm build`, run `pnpm start` and `pnpm worker` in separate PowerShell sessions with the same configured environment so both retain the same database, storage and `SESSION_SECRET`. The worker is required to process uploaded/imported media. If starting either process in a separate terminal, reapply the same values. Do not use the Vite server as the acceptance target. The built server serves `dist/web`, API routes, and health checks on port 3000. Complete first-run `/setup` using a local-only administrator account; demo data initializes after setup. The demo seed is metadata-only and does not provide playable tracks or artwork.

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
- Cover production dark and light using the user's persisted preference, and verify the preference survives reload. The production theme registry currently exposes only Feylore, so alternate application-theme acceptance is deferred until a distinct palette is registered. A development-only alternate palette may be captured as separately labeled visual fixture evidence, but cannot count as production theme or persisted-preference acceptance. Do not set CSS variables through DevTools and call that theme acceptance.
- Capture the production route families above with representative artwork/metadata; include album/artist grid and list, artist/album detail, podcast show/episode list, track/episode lists, persistent player/queue, and mobile player plus navigation/selection.
- Exercise pointer, keyboard and touch interactions where applicable: search, domain filters, sort, pagination, grid/list, selection, favorite, contextual menu, queue/play/pause/seek, player expand/collapse, navigation, dialogs, drag/drop and focus return.
- Verify cache invalidation after favorite/playlist/shelf mutations and account-switch isolation; use two isolated local accounts if configured.
- Keep screenshot paths, theme preference, viewport, account role, route and fixture seed/version in the evidence index. Compare against Home, Books browsing and Work detail references; label all generated captures post-migration.

## Home review — independent from domain adoption

Source inventory: `HomePage` has a data loading skeleton, recoverable load error, optional intro hero, lazy `HomeWidgetBoard`, recommendation slot and first-run welcome. The board uses the Feylore Widget Registry and React Grid Layout adapter, responsive column counts, edit/save/cancel/reset/add controls, status indicators, and server-backed account-specific layout synchronization with legacy local migration. The retired Comfortable/Compact control was transient and did not write saved layouts. Registry entries include a unified Continue presentation over existing media-specific cards, recently added/finished, favorites, shelves, shortcuts, activity, upcoming and stats summary. Normal browsing uses transparent media sections; edit mode retains widget surfaces. Board and DataTable code-splitting boundaries are retained.

### Home stabilization checkpoint — 2026-12-14

The supplied historical Home mockup was used as a composition reference, not copied: current branding, navigation, theme architecture, widget registry and server-backed layout persistence remain. The populated default now starts with one cross-domain Continue rail, uses unframed media sections, and keeps Activity/Upcoming as contextual Home widgets in the desktop right column. Empty widgets remain absent, so no unsupported social activity, upcoming events, quotes or recommendations are fabricated. The first-run welcome remains available for the supported empty-library state; no large empty hero panel is shown for a populated library. Widget layout and visual appearance are separate concerns; no new appearance settings were added.

The diagnosed responsive defect was React Grid Layout receiving manually clamped layouts as column counts changed, leaving stale item widths after viewport transitions. Home now uses the established responsive RGL layout API, measures its container before mount, persists breakpoint layouts through the Feylore layout contract, stacks below desktop width and reflows content-dependent media heights to avoid overlap. Unit coverage checks stack derivation, persisted breakpoint layouts, legacy minimum-size migration and content-height reflow. Production authenticated Home screenshots were recaptured at desktop (1440×900) and mobile (390×844), with a production-browser horizontal-overflow pass at 390, 768, 1024, 1280 and 1440 px. The isolated demo database has representative records and deterministic locally generated portrait book and square audiobook covers attached through the normal authorized file endpoint. Current evidence is post-migration, synthetic-demo visual material; it is not a restoration of historical captures or full empty/populated, theme, keyboard, touch, widget-drag or accessibility acceptance.

Evidence: `tests/visual-baseline/ui10-closeout/home-desktop-current-theme.png`, `home-mobile-current-theme.png`, and `smoke.json`. Desktop and mobile preserve the current Feylore shell. The demo account has one supported Continue item and four recent works, with no populated Activity/Upcoming data; this sparse data is intentional and should not be padded with invented content. Visual review should decide whether to adjust density/width against the mockup before this checkpoint moves to other routes.

Home is deferred. Keep the default composition, optional welcome treatment, widget backgrounds/colors/borders/opacity, page backgrounds/decorative assets, contextual arrangement, Continue card presentation, grid scale, and full layout editing/responsive/theme/accessibility acceptance open until the final cross-domain review. Do not use sparse fixture content for further Home visual refinements.

## Bundle and collection review plan

The source-map-enabled production web build at the previous checkpoint measured the main entry at `1,922.82 kB` minified / `546.37 kB` gzip, within `0.04 kB` / `0.03 kB` gzip of the last no-map reading (`1,922.78 kB` / `546.34 kB`). The 2026-12-15 production build also passed; its main entry is `1,928.22 kB` / `547.57 kB` gzip. Build configuration differs (source maps were enabled only for the previous measurement), so treat this as a recorded build output, not a like-for-like bundle regression measurement. Earlier Wave B baseline was `1,807.21 kB` / `512.47 kB`; this includes subsequent shared Query/Virtual and page work. Existing warnings remain: Vite's >500 kB chunk warning and ineffective `fontCache.ts` dynamic import because `FontSync.tsx` also imports it statically. Keep those warnings visible; no unrelated optimization was started.

Collection benchmark work is separate from visual adoption. Never infer measured speed from source inspection or browser screenshots. The plan and current source-level risks are consolidated in [todo.md — collection scalability](./todo.md). Benchmark representative 10k and 100k music tracks, plus large creator/album/episode collections, with bounded response page sizes. Record request count/payload bytes, server query count and duration, cold/warm initial page, filter/sort latency, cursor correctness under concurrent ingestion, mounted DOM rows, heap after repeated scrolling, focus/selection retention, and cache invalidation. Compare server query plans and per-item enrichment counts. Preserve full-collection queue/selection semantics without loading the full collection into the browse render path.

Source review already identifies risks in Books/Audiobooks materialization and per-item enrichment, album materialization, full Shelf membership resolution, TV detail episode enrichment, and unbounded series/journal subcollections; see the owning backlog for exact boundaries. These remain **unmeasured**. Do not fold their backend redesign into this UI closeout.

## Acceptance status and known V1 gaps

| Area | Preparation/source status | Executed result |
| --- | --- | --- |
| Shared foundations and Waves A–E | Established/source adoption substantially complete; see reconciliation matrix | Not equivalent to acceptance |
| Production browser harness | Bounded built-app shell/Home smoke; Docker-backed built server | Production app readiness/authentication succeeded. Home responsive correction now passes its bounded width smoke; Home final acceptance remains deferred. |
| Books/Audiobooks pages and interactions | Authenticated full-shell Edge pass against isolated PostgreSQL | Books grid/list, search, sort, selection mode, details, Journal, audiobook creators and detail captured. Favorite, rating and Journal note were exercised; exact evidence and gaps are in the active checkpoint below. |
| Route/theme screenshot matrix | Production full-shell evidence is being accumulated by module | Populated Books dark desktop and audiobook dark desktop references exist. Existing mobile/light captures do not yet demonstrate the populated review member, so recapture is required. Production exposes Feylore's visual palette with light/dark preference; no alternate palette is registered in this production build. Further modules remain outstanding. |
| Playback and local media | Public-domain LibriVox chapter downloaded as AAC/M4B | Browser confirmed the audiobook player entered Playing, displayed advancing progress/duration, and exposed Pause/Resume; keyboard seeking was exercised. Media-session, resume after reload/navigation and audiobook cover remain incomplete checks. |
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
| Authenticated production browser | Home smoke, Music browse and Books/Audiobooks module captures/interactions run. Reader, full cross-domain route/theme matrix and comprehensive accessibility remain open. |
| Playback, comprehensive accessibility and large-library benchmarks | One local audiobook playback pass verified. Queue/session resumption, broad accessibility and large-library measurements remain open. |

### Runtime recovery evidence — 2026-12-14

- Docker Desktop was available for this run. An isolated Compose project (`feylore-ui10`) hosted PostgreSQL 16 on port 55432 with separate `feylore_ui10` and `feylore_ui10_test` databases. Both were migrated. No production or personal database was used.
- Vite preview is no longer the preferred acceptance path. The production server served the built frontend and API together; `/health/ready` returned 200 and a first administrator authenticated in Edge. This avoids the stalled development optimizer path. The bounded smoke still has its 15-second checks and writes screenshots/report before returning a visual failure.
- Production browser traffic exposed the global rate limiter counting static shell requests against the API budget, causing authentication/session endpoints to return 429. The limiter now exempts non-API GET/HEAD requests; API rate limit remains 200/minute. The focused regression verifies 205 health GET requests do not consume the API budget. `tests/music-api.test.ts` and `tests/podcasts-api.test.ts` passed: 9 tests, 0 skipped.
- The authenticated Home captures are post-migration references, not accepted design references. `tests/visual-baseline/ui10-closeout/smoke.json` records the failure and measured React Grid Layout item widths: desktop `main` 1209px client / 1280px scroll; mobile 390px / 645px. The mobile widget item measured 629px wide. CSS `overflow:hidden` would conceal content, so no speculative clipping fix was applied. Owning Home responsive layout work must correct and revalidate this.
- Additional authenticated production captures were made for `/music/albums` and `/music/artists` under the default dark theme. Album showed the seeded “Evening Windows” metadata; artist showed “The Paper Lanterns”. They are preliminary post-migration references only. Podcast capture must use `/audiobooks/podcasts`; a mistaken `/podcasts` path resolved to Home and is not podcast evidence. Screenshots are in the ignored `tests/visual-baseline/ui10-closeout/` directory and are not committed.
- The deterministic MP3 could be generated directly from the existing builder, but the normal `tsx` helper process hit Windows `spawn EPERM`. Authenticated `/add` upload reached the success status. The fixture was not verified as decodable/playable, so playback, seek, pause/resume, queue, podcast episode playback and persistent player coordination remain **unverified**. FFmpeg was unavailable. Browser startup also required the reviewed process permission path; no authentication or authorization was weakened.
- No large-library benchmark was run. Collection rendering, memory, request/payload counts, query counts and mutation invalidation are not measured by these correctness tests.

### Books and Audiobooks acceptance — active checkpoint, 2026-12-15

The built application and PostgreSQL 16 run under isolated Compose project `feylore-ui10`; a review member owns two representative imported EPUB Works and the real audiobook through supported membership endpoints. The administrator's 105 generated EPUB collection remains available as threshold/scroll data and is separate from the curated member. One actual Project Gutenberg cover was adopted through the Books metadata endpoint and is visible on the representative Book grid and detail. Local source assets and fixture provenance are under `.acceptance/books-audiobooks/`; authenticated full-shell captures and the bounded browser report are under ignored `tests/visual-baseline/ui10-books-audiobooks/`. These are post-migration references.

**Verified in the browser:** Books desktop grid and list, search, sort, selection mode with an item selected, Book detail favorite and user rating, Book Journal note creation, and one artwork adoption. A separate authenticated application pass captured audiobook library/authors/narrators/detail and confirmed AAC playback with persistent-player progress, pause/resume and keyboard seek. The real source is the Project Gutenberg / LibriVox public-domain Alice in Wonderland chapter 1 M4B; official source pages are [Project Gutenberg #11](https://www.gutenberg.org/ebooks/11) and the [LibriVox chapter index](https://www.gutenberg.org/files/19573/19573-index.html). These are full-shell, post-migration references.

**Identity recovery now implemented and database-verified:** Ingest Activity provides an explicit identity review flow for ambiguous, user-owned Books and Audiobooks. The candidate list is limited to accessible same-title Works, and the server revalidates the decision before publishing. A database-backed API/pipeline regression imported two valid EPUBs with matching identity, confirmed the second item reached ambiguity, resolved it through the authenticated API, and verified the second file is published as a separate representation/expression under the selected Work. It also verifies an unowned Work is not offered and a forged inaccessible selection is rejected. The retained Project Gutenberg import has not yet been resolved through the browser workflow.

**Focused database regressions, 2026-12-15:** `tests/ingest-identity-resolution.test.ts` and `tests/epub-publication.test.ts` passed against the disposable PostgreSQL test database: 2 files, 6 tests. Coverage includes resolving an owned Work and resuming ingestion, publication identity separation, safe resource path handling, Readium manifest deserialization, XHTML resource extraction/media type, and media-overlay manifest/SMIL parsing. This is API/pipeline/service test coverage, not a browser reader acceptance result.

**Still open or failed:** the EPUB reader returned “This EPUB could not be opened” for the generated two-chapter fixture. Readium successfully deserializes that fixture's publication manifest, so the manifest shape is not demonstrated as the failure; actual authenticated resource delivery and navigator loading still need diagnosis. A prior follow-up selected a similarly titled Work without an attached EPUB, so its “In-app reading is not available for this format yet” response does not validate the uploaded file's reader path. Embedded cover extraction recognizes the OPF cover, but ingestion did not attach it automatically; one representative's actual Gutenberg cover was separately adopted through the supported metadata endpoint (HTTP 200), while other sample Works still use the fallback. The earlier browser report recorded HTTP 429 during a light-theme preference update after repeated route requests; populated member mobile/light capture remains incomplete. Production exposes only the Feylore palette, not an alternate palette. Actual EPUB rendering, bookmarks/annotations, shelf assignment, physical holding, audiobook resume after reload, touch, 100-item virtualization/focus/scroll restoration, text enlargement and screen-reader behavior remain open. Search/filter/pagination and sorting were not yet exercised across all domain facets.

Browser recovery was not repeated against the newly built bundle: the populated acceptance app/worker remains running from the earlier build, and a parallel worker could not bind its fixed health port `3001`. The existing capture's `pageerror` list is empty, but it did not record resource request failures or navigator exceptions because the reader catches all `adapter.open()` errors and maps them to the same generic state. The next reader attempt must use a successfully ingested representation and capture console, failed requests/status/content type, manifest/resource responses, and the original thrown navigator error. Do not infer a reader or authorization defect from the generic message alone. The retained acceptance database/storage and media were not reset or removed.

Large-library fixtures remain isolated from the curated account: 105 EPUB sample copies test thresholded browsing, but no request/payload, mounted-node or memory benchmark is claimed. Keep Books/Audiobooks DB pagination and series/Journal collection scalability with the owning backlog. The reusable isolated database, storage, generated fixture set and public-domain source files are retained for later module and final Home reviews. The authenticated audiobook route works in the administrator pass; the review-member capture was redirected to Home, so role-specific route access needs a focused permission check rather than an assumed module defect.

### Required next acceptance work

### Reviewed Books/Audiobooks visual findings and reader diagnosis — 2026-12-15

The user reviewed the supplied captures: component adoption is provisional; Books and Audiobooks have **not passed functional or visual acceptance**. Repeated Alice copies are threshold fixtures, not a representative ordinary library. Prepare 20–30 distinct Books and 10–15 distinct Audiobooks with legal artwork/metadata and persisted user activity before visual sign-off. Keep the larger deterministic dataset separate. Toolbar weight/wrapping, permanent drag handles, sparse audiobook identity/details, and persistent/expanded player controls remain demonstrated review findings; no further visual edits were made while the prerequisite reader blocker remains.

The latest production server was restarted against the retained `feylore_ui10` database. At the user's explicit authorization, only `ui-home@example.com` and `ui-books-review@example.com` received generated local passwords, retained in ignored `.acceptance/books-audiobooks/credentials.local.json`; no credentials belong in committed scripts or reports. Storage and database records were retained. The earlier temporary Book slug `4pt851` now returns 404; its canonical slug `alices-adventures-in-wonderland-acceptance-copy-003` was used for diagnosis. This identity transition must not be treated as an absent EPUB.

Authenticated Edge captured two concrete initialization defects: Readium received neither positions nor a manifest position-list link, then threw `Cannot read properties of undefined (reading 'locations')`; additionally, an unstable presence callback restarted the reader effect on every render. The adapter now supplies a start locator per spine entry and presence uses a stable callback with current metadata. This reduces the observed open sequence to **3 publication requests** (manifest plus two chapter resources), all HTTP 200 with expected JSON/XHTML types, rather than repeated reopens culminating in HTTP 429. Spine-start locators are coarse chapter positions, not a measured pagination or precise percentage implementation.

The remaining production blocker is **Content Security Policy**: Helmet's production policy rejects Readium's `blob:` chapter frames. Edge replaces them with `chrome-error://chromewebdata/`; Readium then reports cross-origin frame access errors. The navigator also injects scripts and stylesheet blobs, so merely permitting frames is not a complete, security-reviewed integration. Do not disable CSP, add unrestricted inline/eval execution, or disable authentication to manufacture a passing reader. Publication isolation and explicit policies for trusted reader injections versus untrusted publication content need review under the Reader owning backlog. This is an application production integration defect, not Vite startup or damaged EPUB evidence.

The reader now reports a resource failure with Retry and return controls for blocked frames; the original initialization exception or blocked directive is available in the browser console. Actual Edge verification confirms the recovery state instead of an indefinite “Opening book…” screen. Current evidence: ignored `tests/visual-baseline/ui10-books-audiobooks/reader-diagnosis.json` and `reader-diagnosis.png`. These demonstrate failure handling, **not readable content**. Successful reader rendering/navigation/progress/bookmarks/annotations remains blocked. Representative library expansion, remaining audiobook functional checks, player/toolbar/detail refinements and the populated viewport/theme matrix remain pending in the requested sequence. Home and subsequent module batches remain deferred.

Validation for these corrections: disposable-PostgreSQL `books-reader-progress`, `books-reader-bookmarks` and `epub-publication` integration tests passed (3 files, 10 tests). Production frontend build passed with the retained chunk-size and `fontCache.ts` warnings. Targeted ESLint had zero errors and one existing Fast Refresh export warning; changed-file Prettier and diff whitespace checks passed. These service tests do not replace browser reader acceptance.

Continue this Books/Audiobooks batch until the open reading, progress/resume, collection interaction, responsive/theme and accessibility checks above have enough evidence for review. Do not start another module batch yet. Preserve remaining Wave A functional/accessibility checks. After Books/Audiobooks review, continue with Music/Podcasts, Movies/TV, Shelves/Universes/TTRPG, personal/social, and Settings/Administration; return to Home last. Keep UI 1.0 unaccepted until consolidated application validation is complete.

No source-level performance risk is described as a measurement. Bundle and UI browser evidence are distinguished above.

## Run order

1. Provision the disposable database/storage and confirm bounded `/health/ready` readiness.
2. Apply migrations, build production assets, start the built application, create the local admin and a least-privilege account, then seed fictional metadata and legally suitable art.
3. Run the bounded Home smoke for the responsive correction, then accept domain batches in the order documented above; Home visual and functional acceptance is last.
4. Execute actual authenticated page workflows with real supported content. Capture accessibility-tree and screen-reader findings separately from browser smoke checks.
5. Run relevant DB-backed pagination/authorization suites against `TEST_DATABASE_URL` on the disposable test instance, then perform collection benchmarks as a separate workload.
6. Update owning backlogs with pass/fail/unverified per behavior. Do not declare UI 1.0 accepted until consolidated validation and retained Wave A acceptance gaps are resolved or explicitly dispositioned.

For the existing integration-test harness, create a separate disposable database whose name contains the underscore-delimited word `test`; do not point it at the UI fixture database:

```powershell
docker compose -p feylore-ui10 -f compose.dev.yaml exec -T postgres createdb -U feylore feylore_ui10_test
$env:TEST_DATABASE_URL = 'postgresql://feylore:feylore@127.0.0.1:55432/feylore_ui10_test'
$env:DATABASE_URL = $env:TEST_DATABASE_URL
pnpm db:migrate
pnpm test:integration:api
```

The integration harness creates fresh run-owned database clones and requires database-creation privileges. Run API/database tests separately from the production UI database and retain the actual test summary, including failures/skips. See [DEVELOPMENT.md](./DEVELOPMENT.md#testing) for isolation behavior and partitions.
