# Feylore release changelog

Completed implementation passes and verification notes moved from the active backlog. Remaining acceptance and release-readiness work stays in `docs/todo.md` and the owning plans.

## Unreleased — completed passes

### Quick Import and Import Activity

- Added a global Add Media dialog with per-file logical destination routing, file transfer progress, durable follow-up activity links, and the existing physical-copy registration flow.
- Fixed browser imports to the server-enforced Quick Import policy while retaining the existing durable ingestion pipeline; policy overrides are rejected.
- Added Import Activity with system-wide visibility under the existing `ingest.read` permission, server-advertised owner/admin recovery actions, distinct execution, issue, availability and compatibility fields, and separate administrator diagnostics.
- Preserved unresolved intake issues, surfaced durable failure classifications, prevented optional embedded-artwork registration failures from rolling back published media, and added targeted API/reporting tests.
- Typecheck, scoped lint and whitespace/locale checks pass. Database-backed tests and browser/watched-folder/admin regression acceptance remain open because this environment has no explicit disposable `TEST_DATABASE_URL` and Vite process spawning is blocked; see [implementation evidence](../completed/quick-import-activity.md).

### Themes foundation

- Reconciled appearance persistence with the authoritative contract, including animation preference and application font family identity.
- Established the declarative theme registry and contract with semantic tokens, allowlisted overrides, diagnostics, fallback behavior, and light/dark Feylore expressions.
- Added instance-default and personal theme selection through existing preference/configuration storage, plus a development-only monochrome alternate.

### Fonts 1.0

- Completed Waves A–D: shared font registry and storage, built-in/administrator/user fonts, font metadata and uploads, bounded validation, managed asset deduplication, controlled serving, provenance, quotas, administration, personal appearance settings, application typography, Readium integration, reader preferences, relayout protection, and safe fallback behavior.
- Completed integration coverage for permissions, malformed/oversized/unsupported/duplicate uploads, font families, concurrent uploads and quotas, shared availability, removal/disable/account deletion, and fallback behavior.
- Updated V1 scope, architecture, and administrator guidance; completed type, lint, formatting, migration, integration, and unit validation. Browser acceptance and managed backup/restore remain open in the backlog.

### Physical media

- Completed Wave B physical-book ownership and copy workflow for existing Works, including Manifestations, availability and copy filters, private copy attributes, and active-loan deletion safeguards.
- Completed Wave C Add Media/contextual registration, ISBN/title matching, provider confirmation, fileless references, lazy scanning, location suggestions, atomic copy retries, lending/return, and owner-scoped digital identity reconciliation.
- Added multiple independent physical copies per Work with Manifestation attributes, legacy-copy migration, per-copy CRUD, private detail presentation, and active-loan indicators.

## Unreleased — completed validation notes

- Investigated the ingest pipeline file-lock report through the registered worker path; the reported OS-level lock was not reproduced.
- Corrected targeted storage fixture isolation; selected storage, metadata, and ingest checks pass.
- Audited integration coverage, database selection, and database-unavailable skips; current results and remaining failures are recorded in the ingestion evidence.
- Reconciled the lint report: `pnpm lint` reports 23 warnings and zero errors.
- Verified the metadata-ingest canonical-title regression remains covered without exclusions.
- Rechecked typecheck, lint, production/Readium build, and migration checks; they pass with existing warnings.
- Validated disposable PostgreSQL 16 migration, Clubs, protected-file authorization, and spawned-worker audio ingest/recovery paths.
- Recorded the 2026-12-09 consolidated closure and 2026-12-11 Wave D reconciliation in `INGESTION-CROSS-MODULE.md`; these notes do not claim a green full-suite run.
