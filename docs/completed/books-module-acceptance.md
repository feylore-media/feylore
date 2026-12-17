# Books Module — Functional Completion & Design System Acceptance

**Completed:** 2026-12-17  
**Status:** Implemented, tested, benchmarked, and visually verified against the production build and an isolated PostgreSQL 16 curated acceptance database (`feylore_books_accept`).

---

## 1. Summary of Delivered Scope

1. **File-Access Security Hardening (Priority 0)**
   - Hardened `FileService.requireLibraryAccess()` to fail closed for private user avatars, profile banners, unassociated/staging files, work/manifestation covers across all media domains, and physical holdings.
   - Separated `FileService.toPublic()` (safe `displayName` basename; strips `relativePath` and `storageLocationId`) from `toStoragePublic()` (`storage.read`-gated), and closed `relativePath` leaks in Books, Movies, and TV contracts.
   - Enforced authorization on `GET /api/v1/files/:id`, `GET/PATCH /api/v1/files/:id/custom-fields`, `POST /api/v1/downloads`, and `/api/v1/books/series/:id/custom-fields`. Added private ETag/304 caching on `/api/v1/files/:id/content`.
   - Regression suite: `tests/file-access-security.test.ts` (3/3 passed).

2. **Shared Edition Metadata, Technical Metadata Caching & Custom Metadata**
   - Added migration `drizzle/0105_books_editions_representations_tracking.sql` (`creative_work_manifestations.cover_file_id`, `creative_work_identifiers`, historical representation lifecycle columns, `user_release_tracks`, and 6 large-library composite/functional indexes).
   - Built `EditionMetadataService` (`src/server/modules/metadata/editions.ts`) reusing `metadata_records`, `field_overrides`, `metadata_field_provenance`, `creative_work_identifiers`, and `person_credits` with field-specific `Manifestation → Expression → Work` inheritance (`explicit | inherited | missing`), never fabricating edition identifiers or technical facts.
   - Added `"edition"` entity scope to the shared custom metadata system, fixed `global + module` item `PATCH`, and added `includeUnset=true` + `options` support so `select` and `multi_select` custom fields render real UI 1.0 controls.
   - Cached EPUB (including explicit boolean `mediaOverlays`), PDF, CBZ/CBR, and MOBI/AZW3 technical facts into `file_technical_metadata` during ingestion so `GET /api/v1/books/:slug` never re-unzips archives.

3. **Shared Representation Lifecycle & Non-Destructive Replacement/Removal**
   - Extended `RepresentationService` (`src/server/modules/representations/service.ts`) with `previewRemovalImpact()` (strictly viewer-scoped privacy; never leaks other users' private activity), `removeRepresentation()` (soft-retires row as `removed` with `historical_snapshot_json`), and `replaceRepresentation()` (creates a new `active` representation and marks the prior row `superseded` with `replaced_by_representation_id`).
   - Preserves parent Work, parent Edition, unrelated representations, physical ownership records, and all historical reading progress, sessions, bookmarks, annotations, and journal entries.
   - Never silently migrates Readium/Storyteller locators between representations, even on same-format replacement. Optional underlying file deletion revalidates `storage.write`, read-only storage, and shared references at execution time.

4. **SQL-Backed Server-Side Pagination & 100k Multi-User Benchmarks**
   - Replaced unbounded collection loading and N+1 enrichment with `src/server/modules/books/queries.ts` (`listBooksSql`, `enrichBookListItemsBatch`, `listSeriesSql`, `listGenresSql`, `buildBookReadingAnalytics`) supporting numbered server-side pagination (`page`, `limit`, `total`, `totalPages`), deterministic `id` tie-breaking, and cursor compatibility.
   - Verified against an isolated 100,000-book PostgreSQL 16 dataset (`docs/completed/books-module-acceptance/benchmark-100k.json`):
     - Queries per 50-item page: **11 constant queries** (down from ~500 N+1).
     - 100k single-user page 1 SQL `EXPLAIN ANALYZE`: **0.482 ms** (**117.4 ms p50** end-to-end with total count & batched enrichment); deep page 200: **164.6 ms p50**; `Fantasy` genre filter (5k matches): **145.2 ms p50**.
     - 100k multi-user catalog: 50k-member user **112.5 ms p50**, 10k-member user (`addedAt DESC`) **72.0 ms p50**, 1k-member user **49.4 ms p50** (`EXPLAIN`: **21.37 ms**).
     - Known scale note: unindexed substring `ILIKE '%Lantern%'` across 5 text subqueries measured **3.59 s** at 100k; adding `pg_trgm` GIN indexes for >50k substring search remains tracked in the scalability backlog.

5. **Shared UI 1.0 Primitives, Series, Work Detail & Visual Polish**
   - Added shared UI 1.0 `Pagination` and `CoverStack` primitives (`src/web/components/ui/`, showcased in `/dev/ui`), registered 20 Solar icons, normalized deprecated CSS tokens, and fixed `.motionSurface` / `.button` and indicator `.label` icon alignment.
   - Completed Books landing (`/books`), Library grid/list/pagination/selection (`/books/library`), Genres browsing (`/books/genres`), first-class Series browsing (`/books/series`) and Series detail (`/books/series/:id`) with authoritative aggregates and independent Favorite + Release Tracking (`user_release_tracks`), Work detail Hero + dedicated **Files & Editions** tab (`/books/:slug/editions`), KOInsight/KOReader-inspired History analytics (`/books/:slug/history`), and UI 1.0 upgrades across Metadata Editor, Journal, Rate & Review, Reader, and People (`/people/:slug` fixed `/content` URLs, `PEOPLE_WRITE` guards, Favorite + Track Releases).
   - Cleaned up 12 confirmed dead/superseded frontend files (`BookImportPage.tsx`, `ManifestationPanel.tsx`, and 10 orphaned detail/metadata components).

---

## 2. Validation Evidence

| Check | Command | Result |
| --- | --- | --- |
| Typecheck (web + server + tests) | `pnpm typecheck` | Passed (0 errors) |
| ESLint | `pnpm lint` | Passed (0 errors, 14 pre-existing Fast Refresh warnings) |
| Migration journal validation | `pnpm db:check` | Passed (106 migration journal entries validated) |
| SQL linter | `pnpm lint:sql` | Blocked in local Windows Python environment (`pglast` not installed); migration `0105` applied cleanly on fresh PostgreSQL 16 |
| Production build | `pnpm build` | Passed (`vite build` + `tsc -p tsconfig.server.json`) |
| Web unit tests | `pnpm test:unit:web` | Passed (29 files / 185 tests, 0 skipped) |
| Books backend integration & security | `vitest run` (11 files, `TEST_DATABASE_URL=.../feylore_books_test`) | Passed (11 files / 78 tests, 0 skipped) |
| 100k scale benchmark | `npx tsx scripts/acceptance/benchmark-books-scale.ts` | Completed; results retained in [benchmark-100k.json](./books-module-acceptance/benchmark-100k.json) |
| Visual acceptance & Reader regression | `node scripts/acceptance/books-module-acceptance.mjs` | 42 screenshots captured (desktop/mobile, dark/light, comfortable/compact), 0 overflows, 0 broken images |

---

## 3. Retained Visual Acceptance Artifacts

- **Baseline manifest (25 captures):** [baseline/manifest.json](./books-module-acceptance/baseline/manifest.json)
- **Final manifest (42 captures):** [final/manifest.json](./books-module-acceptance/final/manifest.json)
- **100k scale benchmark:** [benchmark-100k.json](./books-module-acceptance/benchmark-100k.json)

### Representative Before / After Links

| Interface | Baseline | Final (Desktop Dark) | Final (Desktop Light) | Final (Mobile Dark) |
| --- | --- | --- | --- | --- |
| Books landing | [baseline](./books-module-acceptance/baseline/01-books-home-desktop-dark.png) | [final](./books-module-acceptance/final/01-books-home-desktop-dark.png) | [light](./books-module-acceptance/final/24-books-home-desktop-light.png) | [mobile](./books-module-acceptance/final/32-books-home-mobile-dark.png) |
| Library grid | [baseline](./books-module-acceptance/baseline/02-library-grid-desktop-dark.png) | [final](./books-module-acceptance/final/02-library-grid-desktop-dark.png) | [light](./books-module-acceptance/final/25-library-grid-desktop-light.png) | [mobile](./books-module-acceptance/final/33-library-grid-mobile-dark.png) |
| Library list | [baseline](./books-module-acceptance/baseline/03-library-list-desktop-dark.png) | [final](./books-module-acceptance/final/03-library-list-desktop-dark.png) | — | [mobile](./books-module-acceptance/final/34-library-list-mobile-dark.png) |
| Pagination & sort | — | [final](./books-module-acceptance/final/04-library-paginated-filtered-desktop-dark.png) | [compact](./books-module-acceptance/final/30-library-grid-compact-desktop-dark.png) | [mobile](./books-module-acceptance/final/35-library-paginated-mobile-dark.png) |
| Series browsing | [baseline](./books-module-acceptance/baseline/05-series-browse-desktop-dark.png) | [final](./books-module-acceptance/final/05-series-browse-desktop-dark.png) | [light](./books-module-acceptance/final/26-series-browse-desktop-light.png) | [mobile](./books-module-acceptance/final/36-series-browse-mobile-dark.png) |
| Series detail | — | [final](./books-module-acceptance/final/06-series-detail-desktop-dark.png) | [light](./books-module-acceptance/final/27-series-detail-desktop-light.png) | [mobile](./books-module-acceptance/final/37-series-detail-mobile-dark.png) |
| Work detail (EPUB + audio) | [baseline](./books-module-acceptance/baseline/07-work-epub-desktop-dark.png) | [final](./books-module-acceptance/final/09-work-epub-overview-desktop-dark.png) | [light](./books-module-acceptance/final/28-work-detail-desktop-light.png) | [mobile](./books-module-acceptance/final/38-work-detail-mobile-dark.png) |
| Files & Editions | — | [final](./books-module-acceptance/final/10-work-editions-tab-desktop-dark.png) | [light](./books-module-acceptance/final/29-files-editions-desktop-light.png) | [mobile](./books-module-acceptance/final/39-files-editions-mobile-dark.png) |
| Metadata editor | [baseline](./books-module-acceptance/baseline/09-metadata-edit-desktop-dark.png) | [final](./books-module-acceptance/final/12-work-metadata-editor-desktop-dark.png) | — | [mobile](./books-module-acceptance/final/40-metadata-editor-mobile-dark.png) |
| Author detail | [baseline](./books-module-acceptance/baseline/06-author-detail-desktop-dark.png) | [final](./books-module-acceptance/final/08-author-detail-desktop-dark.png) | — | [mobile](./books-module-acceptance/final/41-author-detail-mobile-dark.png) |
| Representation Replace / Remove | — | [replace](./books-module-acceptance/final/21-rep-replace-dialog-desktop-dark.png) · [remove](./books-module-acceptance/final/22-rep-remove-dialog-desktop-dark.png) | — | [mobile](./books-module-acceptance/final/42-rep-remove-dialog-mobile-dark.png) |

### Additional Required Work Scenarios

- Multiple editions: [15-work-multiple-editions-desktop-dark.png](./books-module-acceptance/final/15-work-multiple-editions-desktop-dark.png)
- Multiple digital formats (EPUB + PDF + CBZ): [11-work-multiformat-editions-desktop-dark.png](./books-module-acceptance/final/11-work-multiformat-editions-desktop-dark.png) · [16-work-multiformat-desktop-dark.png](./books-module-acceptance/final/16-work-multiformat-desktop-dark.png)
- Linked Audiobook: [17-work-audiobook-desktop-dark.png](./books-module-acceptance/final/17-work-audiobook-desktop-dark.png)
- Physical-only book with active loan: [18-work-physical-only-desktop-dark.png](./books-module-acceptance/final/18-work-physical-only-desktop-dark.png)
- Incomplete metadata: [19-work-incomplete-metadata-desktop-dark.png](./books-module-acceptance/final/19-work-incomplete-metadata-desktop-dark.png)
- Unavailable / incompatible representation: [20-work-unavailable-rep-desktop-dark.png](./books-module-acceptance/final/20-work-unavailable-rep-desktop-dark.png)
- Journal & History analytics: [13-work-journal-desktop-dark.png](./books-module-acceptance/final/13-work-journal-desktop-dark.png) · [14-work-history-desktop-dark.png](./books-module-acceptance/final/14-work-history-desktop-dark.png)
- Read-only user (`BOOKS_READ` without `BOOKS_WRITE`/`STORAGE_READ`): [43-readonly-files-editions-desktop-dark.png](./books-module-acceptance/final/43-readonly-files-editions-desktop-dark.png) · [44-readonly-metadata-edit-guard-desktop-dark.png](./books-module-acceptance/final/44-readonly-metadata-edit-guard-desktop-dark.png)

---

## 4. Remaining / Deferred Items (Preserved in Owning Backlogs)

- Substring search (`q=...` with `ILIKE`) at 100k books measured 3.59 s; adding `pg_trgm` GIN indexes for >50k full-text/substring search belongs in the collection scalability backlog.
- V2 scope remains intentionally deferred: automated external release discovery and Calendar release notifications, PDF/CBZ in-app readers, DNA recommendation engine, external KOReader/Storyteller sync engine, and Photos.
- Broader screen-reader/assistive-technology acceptance, real touch shelf drag/drop, and alternate Themes 1.0 production palettes remain in `docs/UI-1.0-ACCEPTANCE.md` and `docs/todo.md`.
- User-facing documentation updates needed in the separate documentation repository:
  - Document the new **Files & Editions** tab, edition-level bibliographic inheritance (`Edition` vs `Inherited`), Edition custom fields, and safe representation replacement/removal (including non-migration of locators).
  - Document the first-class **Series** browsing/detail experience, **Genres** browsing, independent Favorites vs Release Tracking toggles on Series and People, and the reading-session analytics on the **History** tab.

---

## 5. Final Acceptance Corrections Pass (2026-12-17)

1. **Personal vs. Shared Authorization (`BOOKS_READ` vs. `BOOKS_WRITE` / `FILES_READ`)**
   - Updated personal endpoints in `src/server/http/routes.ts` (`PUT /books/:slug/favorite`, `PUT /books/:slug/rating`, `PUT /books/:slug/progress`, `POST/DELETE /books/:slug/bookmarks*`, `POST/PATCH/DELETE /books/:slug/annotations*`), `src/server/http/reading-history-routes.ts` (`PUT /reading-status`, `POST /reading-history/occurrences`, `POST /reading-positions`, `POST/PATCH/DELETE /journal-entries*`), and `src/server/http/ratings-routes.ts` (`PUT /review`, `PUT /review/finalize`, `DELETE /review`) to require `BOOKS_READ` + library/ownership boundaries rather than `BOOKS_WRITE`.
   - Decoupled `/api/v1/search/tags` (`GET`, `PATCH`, `PUT`) from requiring `FILES_READ` when the user holds the applicable domain read permission (e.g. `BOOKS_READ`).
   - Updated `BookDetailHero.tsx`, `BookJournalPage.tsx`, `BookHistoryPage.tsx`, and `BookReviewPage.tsx` so ordinary `BOOKS_READ` users can manage their own personal state while shared metadata, edition, representation, and storage operations remain guarded behind `BOOKS_WRITE` / `INGEST_WRITE` / `STORAGE_WRITE` and shelves remain guarded behind `SHELVES_WRITE`.
   - Added regression tests in `tests/books-editions-representations.test.ts` verifying a custom `BOOKS_READ`-only role (without `BOOKS_WRITE` or `FILES_READ`) can manage all personal records while receiving `403` on shared metadata/edition edits and `404` on another user's journal entries.

2. **Continue Reading Eligibility**
   - Updated `listBooksSql` (`src/server/modules/books/queries.ts`) for `view === "continue"` to require `wrr.status IN ('reading', 'paused')` or an active progress row where `work_reading_records` / `reading_occurrences` is neither `finished`/`completed` nor `abandoned`, keeping active rereads eligible even when an earlier occurrence was completed.
   - Added regression coverage in `tests/books-editions-representations.test.ts` and verified in production Playwright (`01-books-home-desktop-dark.png`) that `finished` (`Paper Lanterns of Kyoto`) and `abandoned` (`Orchard of Silver Gears`) books are excluded while active reading and active reread (`The Glass Observatory`) appear.

3. **Responsive & Visual Acceptance Fixes**
   - `src/web/components/books/books.module.css`: added `list-style: none; margin: 0; padding: 0` on `.list` to remove mobile/desktop bullet markers and indentation; improved `.cardFormatBadge` / `.cardSeriesPosBadge` contrast scrims for light/dark artwork; tightened `.grid` spacing; allowed `.filterSortGroup` wrapping on mobile.
   - `src/web/components/ui/library-toolbar.module.css`: raised `.toolbar select { max-inline-size: 16rem; }` so `"Accessible digital"` is no longer truncated.
   - `src/web/components/work-detail/work-detail.module.css` & `BookDetailHero.tsx`: recomposed mobile Work hero with compact `5.75rem` left cover alongside primary metadata and immediate action bar; replaced individually bordered star buttons with a single-row borderless `.starRating` pill.
   - `src/web/app/pages/books/BookSeriesDetailPage.tsx`: replaced excessive Series detail pills with a concise inline metadata summary line (`seriesFactsMeta`) + up to 2 semantic badges (`Owned` & `Avg. Personal`) and tighter mobile hero cover sizing.
   - `src/web/components/people/people.module.css`: wrapped `.profileTopActions` and added `@media (max-width: 768px)` header/links stacking on People detail.
   - `src/web/components/books/metadata-edit/metadata-edit.module.css` & `MetadataMatrixFieldRow.tsx`: stacked `.matrixRow` into responsive cards with `data-source` labels at `<= 768px`, preserving provider comparison, provenance badges, and field locking without horizontal scrolling.

4. **Updated Validation & Blocked Reader CSP Finding**
   - `pnpm typecheck`: passed (0 errors).
   - `pnpm lint`: passed (0 errors, 15 pre-existing warnings).
   - `pnpm build`: passed (`dist/web` + `dist/server`).
   - `pnpm test:unit:web`: passed (29 files / 185 tests, 0 skipped).
   - `vitest run --config vitest.integration.config.ts tests/books-editions-representations.test.ts tests/file-access-security.test.ts`: passed (2 files / 8 tests, 0 skipped).
   - Production Playwright pass (`docs/completed/books-module-acceptance/final/manifest.json`): 23 screenshots across `admin@feylore.local` and ordinary `BOOKS_READ`-only `reader@feylore.local` (desktop & mobile, light & dark, comfortable & compact, scrolled mobile Files & Editions admin vs read-only views), `0` horizontal overflows, `0` HTTP 5xx errors.
   - **Blocked validation — Production EPUB Reader CSP**: Under `NODE_ENV=production`, `productionContentSecurityPolicy` (`src/server/http/content-security-policy.ts`) enforces `script-src 'self'` and `base-uri 'self'`, which blocks Readium Web's `blob:` navigator script inside `readium-navigator-iframe` (`verify-reader.mjs` confirmed 3 `readium-navigator-iframe` elements created and XHTML resources parsed cleanly, but the iframe script was blocked by CSP so the reader remained on `"Opening book..."`). Relaxing CSP requires a dedicated security review; tracked in `docs/todo.md`.
