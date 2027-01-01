# Goals (Module 17)

Goals turn a user's intention into a measurable personal or collaborative objective across Feylore's canonical consumption records without creating a duplicate tracking or counter system.

## Shared Evaluation Architecture

- **Canonical source (`ConsumptionCandidateService`)**: `src/server/modules/consumption/candidate-service.ts` reads directly from `consumption_occurrences` (`dismissed_at IS NULL`), `consumption_sessions` (`dismissed_at IS NULL`, honoring `provenance = 'corrected'`), `comicGoalProvider`, `shelf_items`, and `representation_progress` fallback when no canonical occurrence exists. Both `GoalService` (`src/server/modules/goals/service.ts`) and `ChallengeService` (`src/server/modules/challenges/service.ts`) share `ConsumptionCandidateService`.
- **No fabricated metrics**: Missing page counts, durations, or completion records remain missing rather than being synthesized.
- **Supported media domains**: `books`, `comics`, `audiobooks`, `movies`, `tv`, `live_tv`, `podcasts`, and `music`, plus cross-media (`global`) goals.
- **Counting modes**: `distinct_works` (deduplicates equivalent representations and repeat reads/watches of the same work) vs. `occurrences` (counts repeats and manual occurrences).
- **Metrics**: `works`, `pages`, `minutes`, `hours`, `episodes`, `tracks`, `albums`, `active_days`, `streak_days`, and variety (`count_distinct` on `creator`, `country`, `releaseYear`, `series`).

## Recurrence, Timezones & Historical Periods

- `src/shared/goal-periods.ts` resolves DST-safe IANA timezone boundaries (`none`, `daily`, `weekly`, `monthly`, `yearly`, `rolling_days`) and historical period slices (`GET /api/v1/goals/:id/history`).

## Privacy, Collaborative Goals & Integrations

- **Audience & blocking**: `GoalService` enforces `ContentAudiencePolicyService` (`private`, `followers`, `app`) and bidirectional `user_blocks`. `private` goals normalize `federateEnabled = false`.
- **Collaborative & shared goals**: `goal_participants` (`POST /api/v1/goals/:id/join`, `POST /api/v1/goals/:id/leave`) supports `shared_individual` and `collaborative` aggregate goals without disclosing private underlying consumption records.
- **Idempotent milestones**: `goal_milestone_events` (`UNIQUE (goal_id, user_id, period_key, milestone)`) ensures `25%`, `50%`, `75%`, and `100%` milestones emit `ActivityService` records and `DomainEventBus` notifications (`goal.milestone`, `goal.completed`) at most once per period even under concurrent evaluation.
- **Home & Calendar**: `HomeService` projects owned goals into `sections.goals` (`feylore.goals` widget) and `CalendarService` projects active goal `endsAt` deadlines (`domain: "goal"`, `kind: "goal.deadline"`).

## Acceptance Evidence

- Migration `0034_goals_recurrence_collaborative_and_federation.sql` (`pnpm db:check` 35/35 entries, fresh PG16 `drizzle-kit migrate`).
- `pnpm typecheck`, `pnpm lint` (0 errors), `pnpm build` (web + server), `pnpm test:unit` (127 files, 799/799 tests).
- PostgreSQL 16 integration tests: `tests/goals-api.test.ts` (4/4, including `< 200 ms` p95 HTTP latency), `tests/challenges-social.test.ts` (2/2), `tests/stats-api.test.ts` (8/8), `tests/home-api.test.ts` (8/8), `tests/calendar-api.test.ts` (10/10), `tests/profile-platform.test.ts` (21/21).
- Authenticated Playwright Chromium browser acceptance across `/goals/new`, `/goals`, `/goals/:id`, `/home`, and `/calendar` at desktop (`1366×900`), tablet (`860×1024`), and mobile (`390×844`) in Blossom, Dark, and Light themes with 0 errors and 0 horizontal overflows.
