# People Module — Maturity & Acceptance Tracker

**Roadmap Position:** 10 — People (following Books & Audiobooks; preceding Shelves, Universes, Clubs)  
**Status:** Verified & Accepted for Core Infrastructure, Consolidation, 100k/1M Performance, Directory, Profile, Activity/RSS, Calendar/Search, and Interactive Browser Acceptance  
**Authority:** [docs/People.txt](../People.txt), [docs/PEOPLE Landing.txt](../PEOPLE%20Landing.txt), [docs/RELATIONSHIPS-PEOPLE-IMPLEMENTATION.md](../RELATIONSHIPS-PEOPLE-IMPLEMENTATION.md), and the approved People Maturity architectural amendments.

## Classification Legend
- **Implemented & Verified** — Implemented and verified by automated tests, migrations, benchmarks, or authenticated browser acceptance in this cycle.
- **Implemented (Unverified)** — Implemented, but live external behavior or specific hardware remains unverified in this environment.
- **Explicitly Deferred** — Explicitly deferred by the project owner to a later cycle.

## Phase Checklist & Verification Evidence

| Phase | Scope | Classification | Evidence / Notes |
| --- | --- | --- | --- |
| **A** | Core non-disableable People infrastructure & cross-domain permissions | **Implemented & Verified** | Removed `enabledModules("people")` gates; `requirePeopleRead` + SQL visibility (`src/server/modules/people/visibility.ts`). Verified in `tests/people-maturity-acceptance.test.ts` & `tests/web/identity-settings-navigation.test.ts`. |
| **B** | Canonical consolidation (`movie_people`/`tv_people` dropped), role normalization & batch ingestion | **Implemented & Verified** | `drizzle/0018_people_maturity.sql` verified against populated pre-0018 `movie_people`/`movie_credits`/`tv_people`/`tv_credits` tables in `tests/people-final-acceptance.test.ts`. Fixed `mergePersonInto()` identifier transfer; verified ambiguous alias non-merging (`3/3`). |
| **C** | Personalized People directory (Favorites default, filters, cached sorting, preferences, Grid/List) | **Implemented & Verified** | `PeopleDirectoryPage.tsx` verified in headless Edge across `1280×800`, `768×1024`, `390×844` (Favorites default, All People, Filters, Exclude Technical crew, List/Grid toggle, `0` overflows). |
| **D** | Global 5-tab Person profile & contextual module views | **Implemented & Verified** | `PeopleEntityPage.tsx` (`Overview`, `Works`, `Upcoming`, `Activity`, `Metadata`), Favorite vs. Follow preferences, and all 7 contextual routes verified in production browser acceptance. |
| **E** | Shared `external_releases`, public events, verified links & SSRF-safe RSS/Atom | **Implemented & Verified** | `PersonActivityService` deduplicates external releases across contributors, reconciles `user_planned_items` wishlist on acquisition, rejects `DOCTYPE`/`ENTITY` XML bombs, and preserves pinned events on unfollow (`tests/people-final-acceptance.test.ts`). |
| **F** | Cache-first on-demand enrichment, followed-only sweep & provider adapters | **Implemented & Verified (Live: Wikidata, OpenLibrary, TVmaze, Atom/RSS; Unverified live: TMDB key, MusicBrainz)** | Live HTTPS verified for **Wikidata** (`Q471072`), **Open Library** (`OL1394860A`), **TVmaze** (`/people/1/castcredits`), and **Atom/RSS** (`blog.rust-lang.org/feed.xml`). **TMDB** adapter implemented but unverified live (`TMDB_API_KEY` not configured); **MusicBrainz** returned HTTP 404/rate-limit in test environment. Cache-first deduplication, manual cooldown, and stale-cache retention on HTTP 500 verified in `tests/people-final-acceptance.test.ts`. |
| **G** | Calendar, Global `person:` Search, Home, Wishlist reconciliation & Notifications | **Implemented & Verified** | `CalendarService` (`sources=people`) deduplicates followed People's external releases and respects `mediaDomains`/`showInCalendar`; `PostgresSearchIndex` parses `person:` with strict visibility scoping. |
| **H** | Scale benchmarks (`< 200 ms` target), regressions & interactive browser acceptance | **Implemented & Verified** | After removing `unnest(alternate_names)` from the `OR` clause and adding `pg_trgm` GIN indexes (`people_name_trgm_idx`, `people_sort_name_trgm_idx`): **5k/25k** (`Favorites` `25.8 ms`, `Filtered` `24.1 ms`, `Profile` `16.9 ms`), **25k/250k** (`Favorites` `7.2 ms`, `Filtered` `21.7 ms`, `Profile` `6.2 ms`), **100k/1M** (`Favorites` `19.2 ms`, `Filtered` `62.4 ms`, `Profile` `13.6 ms`) — all `< 200 ms` p95. |

## Deferred Items (Out of Scope for This Cycle)
- Collaboration graphs and creator recommendation algorithms.
- Social network analytics or scraping authenticated Instagram/X/Facebook feeds (verified outbound links supported).
- Shelves, Universes, and Clubs maturity cycles.
