# Quick Import and Import Activity implementation

**Implementation date:** 2026-12-16  
**Status:** Implementation complete; database/browser/regression acceptance remains open in `ING-23.17`.

## Delivered

- Replaced the Add page navigation entry with a global Add Media dialog. It reuses the existing upload pipeline and physical-copy registration dialog.
- Added per-file authorized logical destination choices, transfer progress, and links into Import Activity. The server rejects browser policy overrides and snapshots the fixed Quick Import behavior into existing ingestion records.
- Added Import Activity for callers with `ingest.read`, using that existing permission for system-wide activity visibility. Recovery remains limited to the item owner or administrator; the separate administrator diagnostics endpoint returns bounded job evidence and redacts common credential forms.
- Added distinct user status, issue ownership/action, availability, compatibility, retention and failure-class projections. Actions are returned only when the server considers them currently valid. Issues remain visible until their durable evidence is resolved.
- Added retry idempotency for already-active items and cancellation for active unpublished work. Cancellation rejects published items and delegates to existing job cancellation.
- Optional typed embedded-artwork registration failures now add a failed attempt to the existing enhancement stage and allow the publication transaction to complete. Unexpected database/storage errors still fail the transaction.
- Updated ingestion and reporting specifications; preserved unresolved profile-level routing and stress-test requirements. Added focused upload and activity/reporting integration cases.

## Validation evidence

- `pnpm typecheck` — passed (both web/shared and server TypeScript projects).
- Scoped ESLint over the changed TypeScript/TSX and tests — passed with zero warnings/errors after fixing the polling dependency.
- `git diff --check` — passed. Locale JSON parsed successfully.
- `pnpm exec prettier --write ...` could not start because the global pnpm store lock was denied. The checked-in Prettier binary was used to format all changed source/test files directly.
- Focused Vitest unit runs and Vite frontend build were attempted with their local Node entry points; Vite config loading failed with `spawn EPERM` in this environment.
- Integration cases were not run because `TEST_DATABASE_URL` was not configured. Repository test setup requires an explicitly named disposable PostgreSQL database and does not fall back to `DATABASE_URL`.
- Browser visual/accessibility checks and watched-folder/administrative ingestion regression runs remain unverified. No database migration was required.

## Remaining acceptance

Run the focused upload/reporting integration cases against isolated PostgreSQL, then inspect desktop/mobile behavior and validate watched-folder and administrative ingestion. Track that work under `ING-23.17`; do not close broader profile, stress, performance or filesystem requirements based on this implementation.
