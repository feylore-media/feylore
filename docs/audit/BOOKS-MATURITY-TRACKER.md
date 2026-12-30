# Books Maturity Tracker

**Status:** Implemented & Verified for V1 Scope (Joint Books & Audiobooks Maturity & Acceptance Cycle)  
**Accepted Date:** 2026-12-30  
**Roadmap Position:** 8 (after deferred 7. TTRPG; paired with 9. Audiobooks; stops before 10. People)

This tracker records implementation, regression, and acceptance evidence for the **Books** module independently of Audiobooks.

**Classification Key:**
- **Implemented & Verified:** Code, targeted tests, and production acceptance checks passed.
- **Implemented (Unverified):** Code exists but lacks fresh end-to-end runtime/hardware verification in this cycle.
- **Partially Implemented:** Foundation exists with documented remaining work.
- **Explicitly Deferred:** Deferred by the project owner outside V1 / this cycle.

| Functional Area | Classification | Validation & Acceptance Evidence | Remaining / Deferred |
|---|---|---|---|
| 1. EPUB & PDF Reading + Scoped Production CSP | Implemented & Verified | `tests/reader-security-policy.test.ts` (2/2), `tests/books-editions-representations.test.ts` (5/5), `NODE_ENV=production` Edge/Chromium: EPUB `1092 ms` startup / `627 ms` next page, PDF `1012 ms` startup, `/read/*` scoped CSP active, untrusted `<script>`/`onload` blocked inside Readium frame, reload restoration verified | Physical touch-device hardware testing (`Implemented (Unverified)` on real touch hardware) |
| 2. Reader Navigation, Search, Typography, Themes & Fullscreen | Implemented & Verified | `pnpm test:unit` (117/117 files, 749/749 tests), production browser navigation & viewport resize (`1280×800`, `768×1024`, `390×844`) with `0` overflows | — |
| 3. Progress Recording, Restoration & Concurrent Sessions | Implemented & Verified | `tests/reading-progress-acceptance.test.ts` (1/1), `reading-progress-{api,service,sync}.test.ts` (15/15), `books-reader-progress.test.ts` (3/3) | External sync connectors (KOSync, Kobo, expanded Hardcover) & cross-format auto-conversion (`Explicitly Deferred`) |
| 4. Reading Status, Manual Progress, History & Rereads | Implemented & Verified | `tests/books-editions-representations.test.ts` (5/5), `tests/reading-progress-acceptance.test.ts` (1/1) | — |
| 5. Editions, Representations, Physical Copies & Ownership | Implemented & Verified | `tests/books-editions-representations.test.ts` (5/5), `tests/file-access-security.test.ts` (3/3) | — |
| 6. Bookmarks, Annotations, Highlights, Quotes & Journal | Implemented & Verified | `tests/books-reader-bookmarks.test.ts` (2/2) | — |
| 7. Metadata Identification, Protection, Inheritance & Editing | Implemented & Verified | `tests/books-metadata-editor.test.ts` (9/9), `tests/book-canonical-fields.test.ts` (7/7) | — |
| 8. Imports (including Goodreads) | Implemented & Verified | `tests/books-import.test.ts` (9/9), `tests/goodreads-import.test.ts` (3/3), `tests/goodreads-csv.test.ts` (4/4) | — |
| 9. Library, Home, Series, Authors, Genres & Detail Views | Implemented & Verified | `tests/books-api.test.ts` (6/6), `tests/books-detail.test.ts` (1/1), `tests/books-search.test.ts` (9/9); production browser `754 ms` cold / `647 ms` warm library, `783 ms` cold / `713 ms` warm detail | >50k substring `ILIKE` `pg_trgm` GIN indexing tracked in scalability backlog |
| 10. Cross-Domain Related Media (5 Domains) | Implemented & Verified | `tests/cross-domain-relationships.test.ts` (1/1), `tests/audiobooks-relationships.test.ts` (2/2), Movies/TV regressions (`9/9`); production 5-domain detail rendering | Pairwise `shared_universe_with` (`Explicitly Deferred` to Universes maturity) |
| 11. Authenticated Rate Limiting Audit | Implemented & Verified | `src/server/http/app.ts` uses tiered budgets (`auth/anon: 200`, `read: 1200`, `media: 1800`, `write: 400`) keyed by `${tier}:${ip}:${sessionHint}` with static asset exemption | — |

## Verified Evidence Log (2026-12-30)

- **Lineage & Baseline Reconciliation:** Migration journal contains 18 entries (`0000_baseline.sql`–`0017_audiobooks_physical_holdings.sql`) following `ADR-11` baseline consolidation in commit `9de64022`.
- **Production Browser (`NODE_ENV=production`, headless Edge/Chromium, disposable PG16):** `0` console errors (excluding intentional untrusted-script probe), `0` HTTP `>= 400`, `0` horizontal overflows across `1280×800`, `768×1024`, `390×844`.
