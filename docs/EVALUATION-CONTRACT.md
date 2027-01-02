# Feylore Shared Evaluation & Metric Contract

**Status:** Canonical Foundation Contract (Wave 0 — Modules 18 & 19 Pre-Implementation)  
**Applies to:** Goals (Module 17), Challenges & Achievements (Module 18), Personal Stats (Module 19), Profiles, Home, Calendar, and Clubs.

All four experiences read from one canonical consumption, progress, and rating foundation without independent consumption counters, duplicate media providers, or competing definitions of progress and completion.

---

## 1. Domain Boundaries

- **Goals:** Personal or collaborative intentions evaluated over a configured rule and period.
- **Challenges:** Structured, participatory experiences (Simple, Bingo, Quest, Sequential/Orders, Club, Cross-Media) with explicit participation and objective rules.
- **Achievements:** Persisted earned milestones and accomplishments pinned to a definition revision and provenance snapshot.
- **Stats:** Factual observations about consumption, taste, habits, and discovery derived directly from canonical tables.

---

## 2. Canonical Authorities (Single Source of Truth)

| Fact Category | Canonical Table(s) | Retired / Prohibited |
| --- | --- | --- |
| Completions & rereads/rewatches | `consumption_occurrences` (`status = 'completed'`, `dismissed_at IS NULL`) with fallback to orphaned `representation_progress` (`completed_at IS NOT NULL`) | `user_stat_facts` (retired & dropped in migration `0035`) |
| Observed active time & play sessions | `consumption_sessions` (`dismissed_at IS NULL`, `merged_into_session_id IS NULL`) + `consumption_session_intervals` | Synthetic duration from media runtime; storing domain metadata in `original_values_json` (moved to `domain_metadata_json` in `0035`) |
| Ratings | `user_ratings` (with canonical `'tv_show'`, never legacy `'show'`) | Separate per-domain rating tables |
| Comics derived full coverage | Live owner-only projection over `comic_collection_entries` (`coverage_type = 'full'`) bounded by the query date range | Persisting synthetic reading occurrences for covered issues |

---

## 3. Canonical Semantics

1. **Consumption Occurrences vs. Distinct Works**
   - One row in `consumption_occurrences` represents one consumption occurrence of `(work_type, work_id)`.
   - `count` / `occurrences` counts each qualifying occurrence; `count_distinct` / `distinct_works` deduplicates by canonical Work identity (or distinct target attribute such as `creator`, `genre`, `series`, `release_decade`, etc.).
   - All 8 supported media domains resolve consistently via `ConsumptionCandidateService` (`books`, `comics`, `audiobooks`, `movies`, `tv`, `live_tv`, `podcasts`, `music`), including `comic → comics`, `tv_episode`/`tv_show → tv`, and `feylore_channel → live_tv`.

2. **Repeat Consumption**
   - Re-reads, re-watches, and re-listens are distinct rows in `consumption_occurrences` (`is_repeat = true`, incrementing `occurrence_number`).
   - Deleting a file or switching representations does not erase completed occurrences.
   - Goals, Challenges, and Stats may filter `repeatPolicy` (`include` / `exclude` / `only`) according to their rule, but all read the same canonical occurrence rows.

3. **Sessions & Active Days**
   - Only non-dismissed (`dismissed_at IS NULL`), non-merged (`merged_into_session_id IS NULL`) sessions contribute.
   - Merged child sessions are never double-counted alongside their surviving parent session.
   - An **active day** is a local calendar day (`YYYY-MM-DD` in the user's configured IANA timezone) containing at least one qualifying session, completion, or play event.

4. **Active Elapsed Time vs. Content Duration**
   - **Observed active time** comes strictly from recorded session durations (`active_duration_seconds` or `consumption_session_intervals`), never from catalog runtime metadata.
   - **Content duration / runtime** (`durationSeconds`, `runtimeMinutes`, audiobook length) is catalog metadata and must always be labeled as content runtime (e.g., "completed movie runtime"), never presented as observed elapsed viewing/listening time.

5. **Concurrent Activity**
   - Aggregate domain consumption time sums per-domain observed session seconds (e.g., reading while listening to music credits both reading time and music listening time).
   - Cross-media **unique elapsed active time** is computed via `computeOverlapSafeDuration()` over session intervals so concurrent sessions are not summed above wall-clock elapsed time. Where interval precision is `aggregate_only` or `unknown`, aggregate domain totals are labeled accordingly and never silently fabricated as interval-exact.

6. **Streaks & Timezone Boundaries**
   - All calendar day, month, year, and streak calculations use the owner's configured IANA timezone (`user_preferences.timezone`, defaulting to `"UTC"`) via `src/shared/timezone.ts` (`localDayKey`, `localMonthKey`, `localDayBoundsUtc`), handling DST transitions deterministically.
   - Month and year presets are convenience views over one canonical inclusive `[from, to]` local-day range filter.

7. **Rating Values, Scales & Dimensions**
   - Missing ratings (`null`) are distinct from zero ratings and are never coerced to `0`.
   - Simple ratings enforce scale-specific bounds and optional 0.5-step increments (`5_star`, `5_star_half`, `10_point`, `10_point_half`).
   - Weighted qualitative ratings (`calculateWeightedCanonicalScore`) return `null` when no criteria are scored.
   - Mixed scales (`5_star` and `10_point`) are never averaged raw; cross-scale summaries normalize explicitly through `canonicalScore` (`0–100`) and label the active scale.

8. **Metadata Eligibility & Unknown Values**
   - Unknown or missing metadata (e.g., missing genre, country, page count, or creator attribute) remains **unknown** — never silently coerced to a default category or empty-string match in positive filters.
   - Overlapping tags (genres, moods, themes) are counted per tag and must not be presented as mutually exclusive 100% pie/donut proportions.

9. **Manual vs. Automatically Verified Evidence**
   - Provenance distinguishes `observed` (Feylore session/progress), `imported` (sync/migration), and `manual` / user-reported records.
   - Manual/organizer-verified challenge objectives (Module 18) remain distinct from automatically verified canonical consumption evidence.

10. **Corrections, Dismissals, Deletions, Privacy & Recalculation**
    - Dismissed occurrences/sessions, deleted ratings, and edited durations immediately change factual Stats and live Goal/Challenge evaluations because they query canonical tables directly.
    - Non-owner views enforce `user_blocks` (bidirectional), `canViewProfileAsync`, owner disclosure settings (`statsVisibility`, `ratingsVisibility`, `historyVisibility`), per-row `visibility` (`private`, `followers`, `app`), and per-subject `isSubjectDisclosedToViewer` (library membership & enabled modules) at the SQL/service boundary so private activity cannot leak via totals, histograms, drill-downs, Profile summaries, or shared URLs.
    - Achievement award lifecycle (soft revocation on invalidated consumption evidence vs. preservation on file deletion, library removal, archival, or privacy changes) is governed by **D-2** in the Module 18 implementation plan.
