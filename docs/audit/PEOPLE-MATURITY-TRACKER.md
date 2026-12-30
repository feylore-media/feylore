# People Module — Maturity & Acceptance Tracker

**Roadmap Position:** 10 — People (following Books & Audiobooks; preceding Shelves, Universes, Clubs)  
**Status:** Implemented & Verified for Core Infrastructure, Consolidation, Directory, Profile, Activity/RSS, Calendar/Search, and Browser Acceptance  
**Authority:** [docs/People.txt](../People.txt), [docs/PEOPLE Landing.txt](../PEOPLE%20Landing.txt), [docs/RELATIONSHIPS-PEOPLE-IMPLEMENTATION.md](../RELATIONSHIPS-PEOPLE-IMPLEMENTATION.md), and the approved People Maturity architectural amendments.

## Classification Legend
- **Implemented & Verified** — Implemented and verified by automated tests, migrations, benchmarks, or authenticated browser acceptance in this cycle.
- **Implemented (Unverified)** — Implemented, but live external behavior or specific hardware remains unverified in this environment.
- **Partially Implemented** — Core path works with documented gaps.
- **Unimplemented** — Not yet implemented.
- **Explicitly Deferred** — Explicitly deferred by the project owner to a later cycle.

## Phase Checklist & Verification Evidence

| Phase | Scope | Classification | Evidence / Notes |
| --- | --- | --- | --- |
| **A** | Core non-disableable People infrastructure & cross-domain permissions | **Implemented & Verified** | Removed `enabledModules("people")` gates from routing/nav/API/search (`SHELL_NAV_TO_MEDIA_MODULE.people = null`, `SystemSettingsService`); replaced `books.read` with `requirePeopleRead`. Verified in `tests/people-maturity-acceptance.test.ts` & `tests/web/identity-settings-navigation.test.ts`. |
| **B** | Canonical consolidation (`movie_people`/`tv_people` dropped), role normalization & batch ingestion | **Implemented & Verified** | `drizzle/0018_people_maturity.sql` migrates `movie_people`/`movie_credits`/`tv_people`/`tv_credits` into `people`/`person_credits` and drops legacy tables; `MoviesService`, `TvService`, `MusicService` tracks, and `Podcasts` sync to `person_credits`; `resolvePeopleBatch()` & `mergePersonInto()` upgraded. Verified by `pnpm db:check` (19 entries) and integration tests. |
| **C** | Personalized People directory (Favorites default, filters, cached sorting, preferences, Grid/List) | **Implemented & Verified** | `PeopleDirectoryPage.tsx` defaults to Favorites, persists `peopleDirectory` preferences in `user_preferences`, supports `scope`, multi-select enabled media, contextual roles & Movie/TV credit groups (`includeGroups`/`excludeGroups`), local `q`, A–Z, and 9 cached-only sorts. |
| **D** | Global 5-tab Person profile & contextual module views | **Implemented & Verified** | `PeopleEntityPage.tsx` provides `Overview`, `Works`, `Upcoming`, `Activity`, `Metadata` tabs plus Favorite vs. Follow (`mediaDomains`, `roleCategories`, `showInCalendar`, `notifyReleases`, `notifyEvents`). Contextual views at `/books/authors/people`, `/audiobooks/narrators/people`, `/comics/creators`, `/movies/people/list`, `/tv/people`, `/music/artists/people`, `/podcasts/hosts`. |
| **E** | Shared `external_releases`, public events, verified links & SSRF-safe RSS/Atom | **Implemented & Verified** | `PersonActivityService` (`src/server/modules/people/activity.ts`) deduplicates external releases by `(identity_namespace, identity_key)`, reconciles wishlist (`user_planned_items`) when a matching Work enters the library, and reuses SSRF-safe HTTPS RSS/Atom parsing (`DOCTYPE`/`ENTITY` rejected). |
| **F** | Cache-first on-demand enrichment, followed-only sweep & provider adapters | **Implemented (Live External Calls Unverified)** | `PersonEnrichmentService` (`src/server/modules/people/enrichment.ts`) enqueues deduplicated `people.activity.refresh` jobs on stale profile open, enforces manual cooldown, retains stale cache on failure, and restricts `people.followed.sweep` to `user_release_tracks` (`person`). Live upstream TMDB/OpenLibrary/MusicBrainz/TVmaze/RSS calls use mocked/offline verification in this environment. |
| **G** | Calendar, Global `person:` Search, Home, Wishlist reconciliation & Notifications | **Implemented & Verified** | `CalendarService` (`sources=people`) deduplicates followed People's external releases across contributors and includes pinned events; `PostgresSearchIndex` parses `person:` with strict visibility scoping; `PeopleService` indexes canonical People in `search_documents`. |
| **H** | Scale benchmarks, regressions & production browser acceptance | **Implemented & Verified** | Benchmarks on disposable Postgres: **5k/25k** (`Favorites` `25.1 ms`, `Filtered` `118.1 ms`, `Profile` `10.9 ms`), **25k/250k** (`Favorites` `7.1 ms`, `Filtered` `912.4 ms`, `Profile` `7.3 ms`), **100k/1M** (`Favorites` `19.8 ms`, `Filtered` `982.1 ms`, `Profile` `10.0 ms`). Production Edge browser acceptance passed across `1280×800`, `768×1024`, `390×844` (`0` console/page errors, `0` HTTP `>= 400`, `0` overflows). |

## Performance & Limitations Note
- Default **Favorites** (`19.8 ms` p95) and **Profile Summary** (`10.0 ms` p95) stay well under `200 ms` at **100,000 People / 1,000,000 credits**.
- Unbounded `scope=all` combined with `q` substring matching across `unnest(alternate_names)` + per-row credit visibility reaches `982.1 ms` p95 at 100k/1M when matching >10k rows; Favorites-first default keeps normal user browsing fast.
- Live external provider network requests (TMDB/OpenLibrary/MusicBrainz/TVmaze/RSS) and physical touch-screen device gestures were not exercised against live third-party endpoints in this offline test environment.

## Deferred Items (Out of Scope for This Cycle)
- Collaboration graphs and creator recommendation algorithms.
- Social network analytics or scraping authenticated Instagram/X/Facebook feeds.
- Shelves, Universes, and Clubs maturity cycles.
