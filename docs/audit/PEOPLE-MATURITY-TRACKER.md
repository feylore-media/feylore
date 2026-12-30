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
| **F** | Cache-first on-demand enrichment, followed-only sweep & provider adapters | **Implemented & Verified (Live: Wikidata, OpenLibrary, TVmaze, MusicBrainz, Atom/RSS; TMDB requires API key)** | End-to-end `pg-boss` `people.followed.sweep` → `people.activity.refresh` executed against live **Open Library** (`OL1394860A`), **TVmaze**, and **Atom/RSS** (`blog.rust-lang.org/feed.xml`, persisting 10 `person_activity_items` rendered on cached `GET /people/:slug`). **Wikidata** (`Q471072`) and **MusicBrainz** (`a74b1b7f-71a5-4011-9441-d0b5e4122711`, `200 OK`, 588 release groups with `User-Agent: Feylore/1.0 (https://feylore.app)`) verified live; MusicBrainz returns `503` when anonymous IP rate limits are hit, and error retention preserves cached items. **TMDB** adapter requires `TMDB_API_KEY` (unconfigured in environment). |
| **G** | Calendar, Global `person:` Search, Home, Wishlist reconciliation & Notifications | **Implemented & Verified** | `CalendarService` (`sources=people`) deduplicates followed People's external releases and respects `mediaDomains`/`showInCalendar`; `PostgresSearchIndex` parses `person:` with strict visibility scoping. |
| **H** | Scale benchmarks (`< 200 ms` target), regressions & interactive browser acceptance | **Implemented & Verified** | Trigger-maintained `search_names` + `people_search_names_trgm_idx` (`0019_people_search_names.sql`) supports fast name, sort-name, and alternate-name/pen-name/stage-name search (`tests/people-final-acceptance.test.ts` `4/4`, including A–Z `letter` filtering): **5k/25k** (`Favorites` `24.5 ms`, `Filtered` `21.2 ms`, `Profile` `12.1 ms`), **25k/250k** (`Favorites` `10.3 ms`, `Filtered` `22.6 ms`, `Profile` `9.0 ms`), **100k/1M** (`Favorites` `25.7 ms`, `Filtered` `48.1 ms`, `Profile` `10.3 ms`) — all `< 200 ms` p95. |

## Deferred Items (Out of Scope for This Cycle)
- Collaboration graphs and creator recommendation algorithms.
- Social network analytics or scraping authenticated Instagram/X/Facebook feeds (verified outbound links supported).
- Shelves, Universes, and Clubs maturity cycles.
