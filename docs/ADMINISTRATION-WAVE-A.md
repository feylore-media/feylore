# Administration Wave A implementation

Functional configuration, storage and ingestion administration following `ee5ac7c`, 2026-12-07. This milestone extends existing domain services, policy snapshots, capability registry, storage adapters, task admission and reports. Dashboard and Status remain intentional placeholders. Metadata administration ADMIN-10-12, expanded monitoring, extension discovery and release acceptance remain outside this wave.

## Audit and ownership

| Area | Existing authority retained | Wave A change |
| --- | --- | --- |
| Shell | `admin-sections.ts`, AdminLayout, AdminPage, semantic design tokens | Contextual module/mount routes and breadcrumbs; primary destinations remain the approved 35. |
| General / Appearance | ApplicationConfigService, registered themes, user preferences | Atomic section updates, stale general-edit tokens, cancel/dirty guards, instance timezone using existing TaskOperations settings. Appearance/user themes remain independent. |
| Modules | SystemSettingsService and media/feature module catalogs | Explicit review/apply, configuration-bound impact token, affected profiles/tasks/capabilities, detail links, empty enabled-media list now means deliberately disabled. |
| Storage | StorageAdapter, storage locations, libraries/assignments, ingest roots | Bounded searchable inventory, role/module/capacity/availability, detail/edit revisions, external manager, processing disablement, guarded unused-registration removal. |
| Profiles | ProcessingPolicyService and ingestion.profiles.v1 | Existing create/edit/clone/import/export retained; rejects unknown formats and overlapping equal-priority enabled routes; registered operation selections extend existing policy snapshots. |
| Stage configuration | Ten-stage pipeline, module defaults, specialized conversion/CTC/storage/reporting forms | Actual format catalog and preserved profile/module/mount context, effective selection/hook display, reusable schema fields and ordered hook controls, authoritative metadata links. |
| Runtime | Existing CapabilityRegistry and ingestion worker | Configured primary and hooks run through the existing registry, with availability, position, dependency, duplicate selection, configuration and adjacent input/output contract checks. Core gates remain outside replacement selection. |
| Operations | Existing task registry, resources, schedules, batch and maintenance reports | Storage/pipeline views link to those owners; no duplicate scheduler or filesystem manager. |

Existing Providers, Priority, Formatting, Ratings, Users, Roles, Audit and theme screens remain on their established routes and APIs. Processing was already removed by the foundation milestone; the redundant auto-saving module mutation and obsolete display-only storage upload controls are removed here. Runtime and domain algorithms remain in their owners.

## Configuration and concurrency

`AdminSelectionField` supplies controlled catalog selectors; existing mount selectors, storage/reporting fields and conversion/CTC editors remain shared. Profile overrides distinguish inheritance, explicit values and reset. Module defaults and general configuration use server-computed content tokens with transactional checks; profiles retain document revisions and per-profile versions; mounts use integer revisions. Updates preserve other configuration sections. A stale save returns an actionable conflict rather than silently overwriting changes.

Forms have explicit save/cancel, loading/error/empty/unavailable states and native unsaved-navigation protection. Chromium Navigation API covers same-document links and history changes; beforeunload protects leaving/reloading. The fallback protects links and document unload; equivalent history interception on browsers without that API has not been accepted. No configuration state manager or UI framework is added.

Schema fields expose registered primitive, enum, boolean and numeric constraints; complex domain configuration uses the existing specialized editors. No editor pretends that an unsupported nested capability schema is configurable. Hook controls use labelled native controls and move-up/down buttons. The shipped registry currently has no optional hooks for many operations; these are explicit empty states. Test-only hooks demonstrate real execution and ordering and are not installed production processors.

Profile imports are limited to 1 MiB in the UI, parsed through the strict nonsecret versioned schema and staged for review/save. Unknown file types, incompatible processors, duplicate hooks, bad ordering/configuration and attempts to replace mandatory core operations are rejected. Protected installation credentials stay outside profile documents. Profiles cannot widen current mount permissions, authorizations or resource limits. Existing imports keep their captured configuration; live revocation remains authoritative at execution and publication.

## Modules and instance settings

General configuration retains instance name, locale and theme settings. Locale options remain en/en-GB/fr/de with existing English fallback; no translations are generated. Timezone reads/writes the existing task-platform setting and revision. Existing schedules retain their explicit timezone; new schedules inherit the instance value. Administrators edit saved schedules deliberately.

Module preview shows disabled domains, active operations, enabled affected schedules, matching profile identities/versions and registered capability availability. Apply checks the preview token and serializes configuration mutation. Disablement changes configuration only: canonical metadata, Files, representations, memberships, media and private history are not removed. Live queue eligibility and publication authorization recheck enabled modules. An explicitly persisted empty media list no longer silently re-enables defaults. Module and capability availability are separate; optional dependencies are not installed or enabled automatically. Domain settings link to the owning pipeline/metadata controls; reader/playback capability is not inferred from ingestion support.

## Storage lifecycle

Migration 0088 adds `processing_enabled`, `external_manager` and `revision`, defaulting existing mounts to enabled with unchanged ownership/hash/operation settings. Fresh and supported-upgrade behavior is covered with isolated databases and repeat startup.

Inventory uses bounded ID pages and search, with configured role/module assignments, path, ownership, runtime health and capacity. An unavailable root is distinct from an empty root. Registration requires an existing readable canonical directory and rejects overlapping configured roots; it does not mkdir a missing volume. Mount paths remain immutable through editing; deployment mounts are managed by deployment configuration.

Details expose read-only/external restrictions, effective source mutation permissions, managed hashing, hardlinks (default off), libraries, watched roots and applicable profiles. Destination/naming/retention configuration links to the existing storage-policy and naming preview controls. Hash-disabled external sources retain their existing reference restrictions. Hardlink eligibility still requires explicit operation policy, mount permission and runtime filesystem checks.

Disabling new processing retains the mount and existing readable files, stops its watched roots and blocks new processing admission/live commit. Re-enabling does not silently turn watched roots back on. Removal is available only after a fresh impact preview and only for an unused, unreferenced, non-deployment-configured registration. Foreign key references and profile/settings references prevent removal. The transaction locks the mount and configuration boundary; no filesystem bytes, canonical records or history are deleted. Referenced mounts must be disabled, not detached behind existing data.

## Pipeline and stages

The overview uses the actual format inventory with explicit module context. Context persists in URLs and stage/profile links. A selected profile can be previewed explicitly, labelled as a selected-profile preview; the ordinary route still resolves deterministic priority. Preview endpoints read configuration/evidence and may inspect destination occupancy through existing storage preview; they do not publish, write media, create jobs or call metadata providers.

| Stage | Administration behavior |
| --- | --- |
| 01 Discovery | Existing watched-source forms and grouping defaults, registered intake routes, explicit fixed two-second stable-write safeguard, persisted browser-only file-count limit. Mount imports/scans are not subject to that count. |
| 02 Validation | Actual format catalog and review behavior; security/container/integrity checks remain mandatory. |
| 03 Extraction | Compatible registered embedded metadata/identifier/technical/artwork operations, primary/configuration selection and supported hooks; core evidence checks remain authoritative. |
| 04 Identification | Existing duplicate/identity policies, effective hash availability and review warnings; links to existing matching settings. |
| 05 Metadata | Effective mode, bulk threshold/mode, completeness fields and deferred eligibility references; links to General/Providers/Priority/Datasets/Cache instead of parallel configuration. |
| 06 Conversion | Existing compatible input/target/implementation, skip-compliant, validator/failure and resource controls; configured selections run through the same conversion path. |
| 07 Enhancement | Existing Storyteller CTC companion, deferral, availability/installation status and resource controls. Missing local models/remote authorization remain explicit. No model download or mandatory inference dependency is added. |
| 08 Organization | Existing destination assignment, naming engine, provisional metadata-dependent paths and collision preview. |
| 09 Storage | Existing copy/move/reference/hardlink, hashing, verification and retention controls; verified canonical publication precedes source retirement. External reference remains in place. |
| 10 Publication | Existing reporting/recipient policies and report links; independent items publish incrementally and intentional optional deferral does not hold publication. Canonical registration cannot be skipped. |

Operation configuration is part of the existing module/profile snapshot. Replacements are limited to registered extraction and publication-conversion operations. Configuration cannot replace authorization, archive safety, identity authority, durable transfer verification or canonical publication. Ordinary progress, search, notifications and background recovery remain event driven and owned by their existing services.

## Validation and limits

Primary environment: existing Linux Docker amd64 runtime, PostgreSQL 16, uniquely named isolated test databases and temporary media. No application image or architecture matrix was built. Targeted API/worker fixtures cover optimistic edits, stale impacts, no-data-loss disable/removal, unavailable roots, retained file bytes, profile priority/compatibility, actual configured replacement/hook ordering, side-effect-free preview, snapshot/retention/reference behavior and authorization. Existing storage-policy cases exercise managed EPUB/PDF/CBZ and external/hash-disabled routes.

Representative Edge checks run at 1440x900 and 390x844 in light/dark themes: configuration/timezone save, storage inventory/detail/impact/empty search, module preview/cancel, stage context, browser upload limit, profile creation/save, and dirty navigation cancellation. Screenshots are inspected. This is not exhaustive screen-reader, browser or large-library acceptance.

Application checks use server/frontend TypeScript, changed-code ESLint, Prettier, migration journal validation and the frontend build. Targeted commands and observed results are recorded below. Full-suite release acceptance, network/physical-volume behavior, arbitrary plugins and comprehensive Metadata administration remain open in their owning backlogs.


### Recorded checks

The isolated Docker helpers invoke `node node_modules/vitest/vitest.mjs run --config vitest.integration.config.ts <files>` (or `vitest.config.ts` for the small unit group), with a unique test database and temporary media. Across these targeted runs, **81 tests passed with no skips**:

| Test files | Passed |
| --- | ---: |
| administration-wave-a, administration-migration | 10 |
| system-modules | 7 |
| processing-policy-api | 9 |
| admin-storage-jobs | 8 |
| ingestion-storage-policies | 10 |
| task-platform | 9 |
| application-config | 18 |
| ingestion-capabilities, administration-configuration, theme-registry | 10 |

The final two-file run repeated all 10 Wave A/migration cases, including holding an active import at a registered hook, changing the live module configuration, then proving that the import still executes its captured replacement and ordered hooks. This repeat is not counted twice above.

- `node tests/administration-wave-a-browser-smoke.mjs`: passed all four desktop/mobile and light/dark combinations against the isolated browser fixture; representative screenshots inspected, including mobile empty search.
- `node node_modules/typescript/bin/tsc -p tsconfig.json --noEmit` and `-p tsconfig.server.json --noEmit`: passed.
- Changed/new TypeScript and browser-script files through ESLint: passed.
- Changed implementation files through Prettier: formatted; `git diff --check`: passed.
- `node node_modules/drizzle-kit/bin.cjs check`: passed; `node scripts/check-migrations.mjs`: validated 89 journal entries.
- `node node_modules/vite/bin/vite.js build`: passed, with the existing large-chunk advisory.

Intermediate failures exposed a test using an obsolete intake method, shared fixture policy state, incomplete empty-module handling and a misplaced React hook. Each was corrected and the affected cases rerun; no assertion was weakened or test excluded. A final verification invocation was refused by the test isolation guard because its newly created database name omitted `test`; it was rerun successfully with a correctly named fresh test database. No production database or user media was used. Full-suite and release validation were not run.
