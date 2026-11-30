# Feylore — Development Backlog

**Last updated:** 2026-11-29  
**Current development version:** 0.1.2  
**Product authority:** [V1-SCOPE.md](./V1-SCOPE.md)  
**Design authority:** [DESIGN-SYSTEM.md](./DESIGN-SYSTEM.md)

This is an active backlog, not a changelog or a specification. Completed implementation details belong in feature documentation, release notes and Git history. The original implementation-pass tracker is retained in [todo-implementation-history.md](./todo-implementation-history.md).

- Unchecked items represent remaining work or verification, not necessarily absent infrastructure.
- Current release priorities take precedence over the historical implementation sequence.
- Later work is not authorized merely because it appears here. Confirm scope before implementation.
- Proposed changes that conflict with V1-SCOPE require an explicit product decision and corresponding documentation update.

## 1. Current development — 0.1.2

### 1.1 Repository maintenance

- [x] Adopt revised agent and design guidance; reconcile competing references.
- [x] Reconcile active documentation references and distinguish implementation from verification.
- [x] Review CI, nightly and stable release workflows; eliminate redundant validation and obsolete preview paths.
- [ ] Ensure isolated test databases and no temporary test exclusions.
- [ ] Eliminate database fallbacks and silent database-unavailable skips in automated validation; many tests use `DATABASE_URL` or default local databases, and `vitest.config.ts` aliases test URLs to it. Require explicit disposable test databases, deterministic fixtures and cleanup; verify full-suite coverage.
- [x] Preserve mandatory release validation, multi-architecture distribution and installation assets in workflow definitions.
- [x] Update draft release notes with implemented deployment, migration and demo seed work.

### 1.2 Ingest 1.0 — shared pipeline and operational experience

Existing discovery, jobs, storage services and domain processors are foundations, not a completed ingest product. Treat this as a substantive feature pass. Inventory and reuse existing behavior before replacing it.

**Discovery and identification**

- [ ] Define a shared ingest lifecycle and durable state contract using existing ingest records where appropriate.
- [ ] Unify watched roots, browser uploads and manual import entry points.
- [ ] Keep in-place library scanning distinct from ingestion; scans must not create ingest items or move source files.
- [ ] Identify supported file types, classify media and group related files/directories.
- [ ] Handle incomplete transfers, repeated discovery, unsupported files and ambiguous classification.
- [ ] Define domain processor capabilities and supported formats; document actual support by media type.

**Metadata and decisions**

- [ ] Extract embedded and path-derived metadata with provenance.
- [ ] Match existing Works and provider candidates; preserve canonical metadata and user overrides.
- [ ] Define confidence and manual-review behavior without inventing certainty.
- [ ] Detect duplicate files, representations and candidate Works without conflating their identities.
- [ ] Provide explicit duplicate resolution and destination selection.
- [ ] Define per-media processing policies and safe defaults.

**Processing and commit**

- [ ] Establish configurable logical stages and domain-specific processing hooks.
- [ ] Support optional conversion/normalization, including existing EPUB behavior.
- [ ] Provide naming and organization templates with safe path resolution.
- [ ] Implement or verify copy → verify → commit → retire-source behavior; never remove source data before successful commit.
- [ ] Preserve read-only/external storage and existing user organization.
- [ ] Make retries idempotent; recover interrupted processing and prevent duplicate file-location records.
- [ ] Define cancellation, retry and reprocessing semantics, including partial failures.
- [ ] Trigger artwork, indexing and relevant events after successful commit.

**Operational UI**

- [ ] Provide an ingest queue with meaningful stage, status and progress information.
- [ ] Provide needs-attention review, candidate selection and duplicate resolution.
- [ ] Provide actionable failure details, retry and appropriate bulk actions.
- [ ] Expose ingest roots, processing policies and organization settings in administration.
- [ ] Separate user-facing ingest activity from low-level job diagnostics.
- [ ] Verify authorization, upload safety, filesystem boundaries and recovery behavior.

**First-pass boundary:** prioritize a reliable shared lifecycle and end-to-end Books workflow. Extend other existing processors through the same contracts where feasible; do not claim full media coverage without verification. Full cross-domain format coverage remains V1 follow-up. No arbitrary executable pipeline plugins in this pass.

### 1.3 UI 1.0 — shared interface foundation

Follow DESIGN-SYSTEM.md. Improve existing interfaces incrementally rather than replacing the entire frontend.

Implementation milestones and the approved design reconciliation are recorded in [UI-1.0-RECONCILIATION.md](./UI-1.0-RECONCILIATION.md). These are internal milestones, not releases. Capture browsing, detail, settings and administration references immediately before their respective migrations. UI 1.0.2 through 1.0.5 may overlap.

- [x] Document the initial cross-frontend component and CSS inventory, reconciliation alternatives, and UI 1.0.1–1.0.9 roadmap.
- [x] Approve design direction and reconcile DESIGN-SYSTEM.md, including the multi-theme architectural direction.
- [ ] Confirm inventory migration priorities and resolve the detailed theme contract decisions for implementation.
- [ ] Complete theme persistence validation across devices and measure startup flashing; authenticated browser checks cover reload, new session, instance default, user override, system/light appearance and unavailable cached identity. Versioned token validation and third-party diagnostics remain incomplete.
- [ ] Continue Home and shell refinement, shared media and form primitives, preview coverage, accessibility and cross-theme interaction testing; the initial slice is not complete.
- [ ] Complete safe local asset slots and theme-aware branding; verify all theme selection and fallback paths in the application.
- [x] Capture isolated Books browsing references before the initial toolbar migration.
- [x] Capture Book detail before the initial shared identity composition change; capture desktop and mobile after in three appearances.
- [ ] Continue Book detail migration and validate tabs, reader actions, journal and metadata interactions; the initial composition is not a complete detail migration.
- [ ] Continue Audiobooks browsing migration beyond the initial shared toolbar, with domain-specific states and accessibility checks.
- [ ] Add an efficient library API contract for collection and filtered-result totals; do not load every record to compute counts.
- [ ] Complete Books browsing migration across filters, views, selection, loading and responsive states; the first shared input/select migration is partial.
- [ ] Replace the Books browsing drag handles without losing drag-to-shelf behavior; a handle-free prototype reached the drop target but did not complete the drop in the browser fixture, so the existing handle was retained pending investigation.
- [x] Capture a minimum viable isolated shell and Home reference with populated and empty states at desktop and mobile sizes.
- [ ] Capture browsing, details, settings, administration and interaction states as those interfaces are migrated.

- [ ] Inventory shared components and duplicated interaction patterns.
- [ ] Consolidate buttons, icon buttons, inputs, selects, toggles and other form controls.
- [ ] Consolidate menus, popovers, dialogs, tooltips and feedback states.
- [ ] Reuse artwork containers, metadata rows, section headings and progress indicators.
- [ ] Standardize filter bars, selection toolbars and contextual actions.
- [ ] Review CSS ownership, semantic tokens and Solar Icons usage.
- [ ] Refine application shell, sidebar and Home against approved design direction.
- [ ] Improve library browsing and detail-page composition while preserving domain-specific layouts.
- [ ] Review mobile, keyboard, touch, light/dark and accessible interaction states.
- [ ] Define visual reference states for Shell, Home, Library and a representative Detail page against the approved mockup.
- [ ] Remove or migrate superseded CSS and components as each area moves to UI 1.0.
- [ ] Consider a lightweight development-only component preview surface; avoid a new framework without demonstrated need.

### 1.4 Themes and fonts 1.0

Native capabilities first; design extension contracts that can later support plugins. This expands the original V1 theme boundary and requires corresponding scope documentation.

- [ ] Define a declarative theme contract and registry using existing semantic tokens.
- [ ] Register the default Feylore theme with light and dark expressions.
- [ ] Plan approximately ten built-in themes separately from UI 1.0 and define safe future plugin-theme distribution and compatibility.
- [ ] Support instance default theme and personal selection.
- [ ] Support administrator-managed theme installation, validation, preview and removal.
- [ ] Provide reset and safe fallback behavior for missing or invalid themes.
- [ ] Establish a shared instance font registry.
- [ ] Allow administrator font uploads and optional user upload permission.
- [ ] Make uploaded fonts available across the instance; personal selection remains independent.
- [ ] Support application typography and independent reader font preferences.
- [ ] Validate font formats, size and content; serve safely and handle missing fonts.
- [ ] Decide supported formats, quotas, removal behavior and licensing guidance.

First pass: declarative theme values, not arbitrary CSS/JavaScript execution, a marketplace or a full visual theme editor.

### 1.5 Statistics widgets 1.0

Reuse the existing statistics fact store, aggregation services and visibility rules. Do not build a parallel analytics system.

- [ ] Define a shared widget registry, configuration schema and supported surfaces/sizes.
- [ ] Reuse statistics query contracts with date-range and media-domain filters.
- [ ] Extract existing statistics visualizations into reusable widgets where appropriate.
- [ ] Provide initial widgets for completions, consumption time, activity over time, genres and media distribution where authoritative data exists.
- [ ] Support per-user widget selection, ordering, visibility and configuration.
- [ ] Integrate widgets into Stats first; expose selected widgets on Home and profiles where appropriate.
- [ ] Enforce viewer-aware privacy and source visibility before aggregation.
- [ ] Provide accessible charts, loading, empty and unavailable states.
- [ ] Preserve a useful default layout without requiring customization.

First pass: built-in widgets and bounded configuration, not a free-form dashboard builder or third-party executable widgets.

### 1.6 Release readiness — when feature scope is complete

- [ ] Resolve confirmed regressions and assess outstanding validation failures.
- [ ] Run normal full CI with no exclusions.
- [ ] Verify clean and demo installation behavior and supported upgrade path as affected by changes.
- [ ] Verify production distribution, security checks and installation documentation.
- [ ] Finalize release notes and obtain explicit publication approval.

## 2. Known defects and validation debt

The last reported 0.1.2 full-suite run was not green (884 passed, two failed, eight skipped following storage fixture setup failure). Focused storage and duplicate-ingest reruns passed; ingest pipeline failures remained. These are reported observations, not independently reproduced findings.

- [ ] Investigate ingest pipeline Windows file-lock failure; distinguish fixture/environment issues from production behavior.
- [ ] Investigate duplicate file-location constraint failure and verify retry/concurrency invariants.
- [ ] Resolve or verify storage fixture setup isolation and skipped coverage.
- [ ] Reconcile the reported 23 existing lint warnings against current code; address as appropriate.
- [ ] Verify prior metadata-ingest canonical-title regression remains covered without test exclusions.
- [ ] Recheck historical September typecheck, lint, Readium build and migration-tool issues before treating them as current defects; see archived tracker.

Do not expand unrelated feature tasks into blanket defect remediation. Record new confirmed failures here and distinguish local environment failures from application regressions.

## 3. Larger platform initiatives — sequencing to be decided

### 3.1 Plugins and extension architecture

Plugins are a substantial platform initiative, not merely metadata provider configuration. Native ingest processors, themes and widgets should inform extension contracts before a general runtime is selected.

- [ ] Inventory existing registries, provider adapters, job handlers and extension points.
- [ ] Define extension categories: metadata, ingest, conversion, integrations, themes, widgets and specialized shelf presentations; assess notifications and federation separately.
- [ ] Distinguish declarative packages, trusted built-in extensions and executable third-party code.
- [ ] Define manifest, identity, versioning, compatibility and capability contracts.
- [ ] Design installation, enable/disable, configuration, update, rollback and removal lifecycle.
- [ ] Design instance permissions, user consent where applicable, secret handling and auditability.
- [ ] Define filesystem, network, database, job and user-data access boundaries.
- [ ] Evaluate isolation, resource limits, failure containment and recovery.
- [ ] Define safe frontend extension surfaces and prevent arbitrary UI code injection by default.
- [ ] Decide packaging, distribution, trust and signing policy before external execution is supported.
- [ ] Provide developer documentation and contract tests after the architecture is approved.

No marketplace, external runtime or arbitrary code execution is committed to 0.1.2. Plugin release allocation remains undecided.

### 3.2 Library organization and specialized shelves

- [ ] Resolve Audiobook and TTRPG presentation/persistence boundaries using existing specialized shelves (Universals/Universes terminology to be reconciled).
- [ ] Define contextual metadata, custom ordering and specialized browse presentations without duplicating Works or files.
- [ ] Preserve semantic relationships, Series ordering and independent representation deletion.
- [ ] Review migration implications and existing domain behavior before changing identity models.
- [ ] Complete TTRPG classification, system/publisher/edition metadata, resource sections and filtering.
- [ ] Support campaign organization, assignment, ordering and resource views using existing library items.
- [ ] Integrate campaign context with Clubs and evaluate TTRPG metadata sources.

### 3.3 Clubs and federation

- [ ] Design opt-in federation for Clubs and social features, not media-file sharing.
- [ ] Define instance, user and Club controls independently; enabling federation must not publish existing private content automatically.
- [ ] Define remote domain allowlist/blocklist policy with wildcard handling.
- [ ] Define private Club membership, remote moderation, reports, revocation and privacy boundaries.
- [ ] Evaluate Hardcover Club API integration and future ActivityPub compatibility without committing to a protocol prematurely.
- [ ] Resolve artwork exchange, remote identity and data-retention policies.

Federation is proposed future work; protocol and release scope are not yet approved.

## 4. Remaining V1 scope

Reconcile against the repository before implementation. Some requirements may already have partial or complete implementations.

### Platform and administration

- [ ] Complete metadata provider configuration, integrations and operational status surfaces.
- [ ] Complete scan/processing management, administrative audit log, dangerous-action confirmations and bulk operations.
- [ ] Improve admin-facing error reporting and system health information.
- [ ] Complete general user preferences and device-specific settings/state UI where needed.
- [ ] Review account, reading, playback, downloads and notification settings completeness.

### Library, metadata and search

- [ ] Extend reliable ingest coverage to remaining supported media domains after Ingest 1.0.
- [ ] Complete People search indexing and `person:` qualifier support.
- [ ] Finish relationship authorization, domain and performance verification.
- [ ] Review metadata provider coverage, canonical overrides, provenance and artwork behavior.
- [ ] Review Live TV schedule/EPG and channel discovery support.
- [ ] Complete TTRPG scope through the approved specialized-shelf architecture.

### Clubs and personal experience

- [ ] Reconcile remaining Club work-selection metadata filters with the revised Selection Rounds implementation.
- [ ] Support Club-launched watch/listen sessions within the existing playback boundary; no advanced synchronization implied.
- [ ] Complete TTRPG campaign Club context.
- [ ] Define and implement standalone personal Journal scope; existing annotations and explicit Club sharing are not a complete Journal.
- [ ] Complete activity privacy, limited rating visibility and sharing controls.
- [ ] Verify profile viewing and privacy boundaries; existing profile routes are not proof of complete authorization.
- [ ] Complete remaining Goals consumption/progress candidate providers and meaningful metrics where supported.
- [ ] Ensure unknown sensitive creator metadata remains unknown; never infer it silently.
- [ ] Resolve Challenges V1/V2 scope conflict before implementation; preserve shared Goals/rules architecture.
- [ ] Preserve Achievement grants, provenance and visibility; richer showcase remains future work unless approved.

### Reading, playback and offline

- [ ] Verify reader capabilities against READER.md, including Media Overlays, read-aloud and locator recovery.
- [ ] Review playback progress, resume, mobile/background behavior and representation independence.
- [ ] Improve download and offline UX, cache management and device-aware behavior.
- [ ] Review PWA installation, mobile navigation and offline reading/playback flows.

### Security, privacy and identity

Security is a release concern throughout development, not a final cosmetic pass.

- [ ] Verify secure session lifecycle, invalidation/revocation, CSRF, cookie and security headers.
- [ ] Verify authorization matrix, object-level access, cross-user isolation and admin permission boundaries.
- [ ] Verify authentication and sensitive endpoint rate limits.
- [ ] Verify SSRF, remote resource validation and integration boundaries.
- [ ] Verify filesystem containment, symlinks/junctions, secure uploads and archive handling.
- [ ] Review sensitive information exposure, secrets, logging and administrative audit events.
- [ ] Verify privacy defaults, activity visibility, sharing and user-data deletion behavior.
- [ ] Maintain security regression coverage and production configuration review.

### Quality and accessibility

- [ ] Review large-library pagination, indexing, query bounds and job/scan concurrency.
- [ ] Audit accessibility, keyboard navigation, touch and responsive layouts across primary flows.
- [ ] Audit loading, empty, error, offline and permission-denied states.
- [ ] Review translation infrastructure and external translation workflow for French/German; do not generate translation content automatically.
- [ ] Complete V1 production readiness review when the product scope is actually complete.

## 5. Deferred and future work

See V1-SCOPE §28 and the existing deferred implementation notes (`deffered_scopes.md`). This list groups future work; it does not assign release numbers.

- Photos, magazines, news/RSS, expanded podcasts and non-EPUB reader formats (PDF/CBZ).
- Advanced offline and cross-client synchronization, including KOReader integrations.
- Connected services such as Hardcover, StoryGraph, Letterboxd and other supported integrations; distinguish provider adapters from account synchronization.
- Challenges/Bingo, richer Achievement presentation, Buddy Reads/Watches/Lists and advanced Club sessions, subject to scope reconciliation.
- Richer profiles, presence, following/friends, direct recommendations and shared taste/history; no broad social network in V1.
- Wishlist, physical ownership, list import/export, shelf cloning/mirroring/reordering and portable configuration.
- Richer recommendations, People discovery, additional providers and metadata curation.
- Calendar subscriptions, iCal/RSS, saved searches, followed-media notifications and external calendar integration.
- Advanced theme editing, widget layout customization and external plugin distribution after safe extension contracts exist.
- Deployment configuration tooling and advanced migration/import/export tooling.

## 6. Backlog maintenance

- Keep release priorities at the top; move completed items into release notes or feature documentation.
- Record acceptance criteria in the relevant feature specification when a task becomes substantial.
- Track defects with reproduction and verification status rather than accumulating stale test logs.
- Do not mark a feature complete solely because a schema, endpoint or screen exists.
- Do not silently change V1 scope or assign future release dates.
- Preserve the historical tracker separately; it is not active implementation authority.
