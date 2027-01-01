# Feylore — Agent Guidelines

## 1. Project Identity

Feylore is a self-hosted personal library and media application for organizing, discovering, reading, listening to, watching, and enjoying a user's digital collection.

Feylore is intended to bring books, audiobooks, podcasts, music, movies, television, photos, tabletop RPG material, and related media into one coherent application without pretending that all media behaves the same way.

The product should feel like a carefully designed personal library rather than a generic enterprise dashboard.

The project name is **Feylore**.

The application is primarily English. Internationalization is planned from the beginning, but translation content is not an AI-generation task. Translation strings should be organized by domain and prepared for external translation management.

---

## 2. Core Product Principles

For every media domain, begin domain modeling from the applicable schema.org CreativeWork type and related schema.org vocabulary. Prefer established CreativeWork terminology and relationships wherever they accurately describe the domain. Introduce Feylore-specific concepts only when the concept represents library-management state, application behavior, storage, user state, permissions, or another concern not adequately represented by the standard.

Schema.org is the default conceptual vocabulary for creative works across Feylore, not merely a metadata-provider mapping.

### 2.1 Library first

Feylore is fundamentally a library application.

Files are implementation/storage concerns. User-facing library items are bibliographic Works reached through **library membership**, not files or filesystem paths.

Do not make filesystem structure the primary user-facing model.

Do not assume that a filename, directory, or file extension is the identity of a library item.

### 2.2 Media types are distinct

Books, audiobooks, music, movies, television, photos, and TTRPG material have different domain requirements.

Do not force all media into one generic model merely because doing so appears architecturally elegant.

At the same time, do not duplicate infrastructure unnecessarily.

Shared infrastructure should exist for things such as:

- users
- permissions
- files
- storage
- metadata
- search
- artwork
- downloads
- jobs
- activity
- ratings
- favorites
- collections
- external identifiers

Domain-specific behavior belongs in the appropriate module.

### 2.3 No artificial "primary representation"

A work may have multiple representations.

For example, a user may have:

- PDF
- EPUB
- CBZ
- audiobook

These should not be modeled as a chain in which one representation is inherently the "primary" library item.

Deleting one representation must not implicitly invalidate the others.

Where appropriate, representations may be related to the same underlying work or content, but the system must remain valid if any individual file is removed.

### 2.4 Metadata and files are separate concerns

Metadata describes content.

Files are physical/digital resources available to the application.

Never make metadata correctness dependent upon a particular filesystem path.

Never make deleting a file equivalent to deleting the conceptual library entity unless the user explicitly chooses that behavior.

### 2.5 Metadata is not ownership

Metadata can come from external providers, embedded metadata, filenames, directory structures, user edits, or future metadata services.

The system must preserve provenance where practical.

User modifications should not casually be overwritten by an automated metadata refresh.

### 2.6 Opinionated over feature-bloated

Do not copy Plex, Jellyfin, Calibre, or another product feature-for-feature.

Use other applications as references and comparison points, not as requirements.

Every feature should have a reason to exist in Feylore.

---

## 3. Standards and Modeling

When a domain concept is ambiguous, prefer established standards over inventing terminology.

For metadata and creative works, use `schema.org/CreativeWork` as a routine conceptual reference point.

More specific schema.org types may be used when appropriate.

Do not blindly map every internal database object to schema.org.

Feylore uses **Work → Expression → Manifestation** as its **bibliographic identity layer**. Expressions are associated with Works; Manifestations are associated with Expressions.

**Representation is not a fourth WEM level.** It is a Feylore application/storage abstraction: application-level digital access representation; optionally associated with a Manifestation; may contain one or more Files.

**Library membership**, **Representation**, **File**, and **user state** remain separate concerns that do not collapse into WEM.

Do not expose WEM complexity in UX or require complete WEM data before a file is usable.

Use standards to resolve ambiguity, not to make the application unnecessarily complex.

---

## 4. Architecture

Feylore is a modular TypeScript application with a web frontend, API, background worker and PostgreSQL database.

- Domain services own business behavior and invariants.
- Shared platform services own authentication, authorization, storage, files, jobs, metadata, search, downloads, notifications and activity.
- Shared contracts define validated API inputs and outputs.
- Routes coordinate authentication, validation and service calls; do not duplicate domain logic.
- Frontend components consume public contracts rather than database implementation details.
- Workers use the same domain services and authorization boundaries where applicable.

Choose boundaries based on ownership and behavior, not package count. Prefer existing services over parallel implementations.

A presentation or navigation category does not necessarily require a separate persistence model. Shelves and Universal Shelves can provide specialized presentation, ordering and metadata where supported. Do not change existing domain identity or migrate Audiobooks or TTRPG to a different model without an approved design decision.

---

## 5. Feature Development

Implement coherent, bounded feature slices. Identify the owning domain, shared dependencies, public contracts, permissions, persistence and user experience before editing.

Consider metadata, background jobs, search, playback, offline behavior and mobile accessibility when relevant. Do not require unrelated capabilities for every small change.

Extend existing infrastructure before introducing a new subsystem. A feature is not complete merely because its primary screen renders.

---

## 6. Core Domain Rules

### Users

Users are first-class entities.

Do not assume there is only one user.

Features involving activity, ratings, progress, favorites, recommendations, downloads, and privacy must be scoped appropriately to users.

### Roles

Role management is part of the foundation.

Authorization should be explicit.

Do not scatter ad-hoc role checks throughout the frontend.

The backend must remain authoritative for authorization.

### Files

Files are resources associated with library content.

A single conceptual item may have multiple files.

A file may be replaced or removed without destroying unrelated metadata or representations.

Filesystem paths should be abstracted behind storage services rather than deeply embedded throughout domain code.

### Storage

Storage locations should be configurable.

The system must support the possibility of:

- application-managed storage
- externally managed/read-only storage
- future specialized volumes

Integrations should not require Feylore to rename or reorganize a user's existing collection.

By default, Feylore may take ownership of managed files where appropriate, while preserving an explicit model for read-only or specially managed volumes.

Do not silently modify an existing user's filesystem organization.

### Metadata

Metadata acquisition should be asynchronous where appropriate.

Metadata should have provenance.

Automated metadata updates should respect user overrides.

Metadata failures should not make files unusable.

### Background jobs

Long-running operations should not block HTTP requests unnecessarily.

Examples include:

- scanning
- importing
- metadata lookup
- artwork retrieval
- indexing
- transcoding
- filesystem operations
- synchronization

Jobs must be observable and recoverable.

### Search

Search is shared infrastructure but domain-aware.

Do not flatten all media into a single undifferentiated result model.

Search should be capable of understanding:

- books
- authors
- series
- audiobooks
- narrators
- artists
- albums
- tracks
- movies
- shows
- episodes
- photos
- collections

Use the existing PostgreSQL search infrastructure and domain-aware indexing contracts.

---

## 7. Filesystem and Integration Philosophy

External tools may manage, download, rename, or organize content.

Feylore should integrate with them without allowing their assumptions to define Feylore's domain model.

Examples include tools such as download managers, metadata managers, audiobook tools, ebook tools, or media automation systems.

An integration should have a clear boundary:

```text
External System
      ↓
Integration Adapter
      ↓
Feylore Service
      ↓
Feylore Domain
```

Do not spread external API assumptions throughout the application.

Do not create direct coupling between domain entities and a third-party service.

---

## 8. Privacy

Privacy is a core product feature.

User activity, ratings, reading history, listening history, watching history, statistics, photos, and social activity should have explicit visibility rules.

Do not assume that because information exists in the database it should appear on another user's profile.

Privacy defaults should generally be conservative.

Photos require particularly careful handling.

---

## 9. Offline and Downloads

Offline support is a V1 requirement.

Do not treat downloads as a later architectural afterthought.

The foundation should establish abstractions capable of supporting:

- download requests
- download state
- local availability
- synchronization
- offline playback/reading
- cache management
- removal of downloaded copies
- user/device association where required

The exact implementation may differ by media type.

---

## 10. PWA and Mobile

Feylore is a web application with a first-class mobile/PWA experience.

Mobile is not merely a narrow desktop viewport.

Navigation, playback, reading, downloads, touch interactions, offline behavior, and information density should be considered from the beginning.

Do not create desktop-only architecture and promise to fix mobile later.

---

## 11. UI / UX Principles

Feylore is a personal library, not an enterprise dashboard. Dark-first, content-focused design is the default.

Follow [DESIGN.md](DESIGN.md) for UI implementation rules, visual foundations, iconography, motion profiles, and interaction specifications. Report contradictions rather than silently replacing established design decisions.

**UI 1.0 compliance is a permanent repository-level requirement:**

- **Shared primitives first:** Reuse Feylore's established UI 1.0 primitives (`src/web/components/ui/` and `src/web/components/primitives.tsx`, including `FormSection`, `FormField`, `Input`, `TextArea`, `Select`, `Checkbox`, `Switch`, `Slider`, `FileTriggerButton`, `SegmentedControl`, `StatusIndicator`, `Button`, `EmptyState`) instead of creating page-specific alternatives or raw unstyled `<input type="range">`, `<input type="file">`, or `<textarea>` controls.
- **React Aria behind shared wrappers:** Use React Aria-based shared primitives for accessible interactive controls; do not import `react-aria-components` directly into individual feature pages when a shared Feylore wrapper exists, and extend or add shared primitives (plus showcase them in `/dev/ui`) when a reusable control is missing.
- **Solar icons & semantic tokens:** Use `@solar-icons/react` via `src/web/components/icons/Icon.tsx` and the shared icon registries. Use semantic CSS custom properties (`--color-*`, `--space-*`, `--radius-*`, `--font-*`) and respect theme, color mode, density, and reduced-motion preferences.
- **No decorative bloat:** Avoid unnecessary dependencies, decorative containers around individual controls, and one-off visual languages.
- **Combined functional & design acceptance:** Functional module completion and production design adoption are combined requirements. Every remaining module pass must follow [DESIGN.md](DESIGN.md), use shared production primitives, remove legacy visual patterns within the module, preserve domain-specific presentation, and verify functional workflows, accessibility, responsive layouts, theme independence, `Full`/`Reduced`/`Off` motion profiles, and representative performance. Do not mark a remaining module accepted while deferring its UI adoption to a later pass; resolve shared component deficiencies centrally.

Do not introduce a new visual language as part of an unrelated feature.

---

## 12. Navigation

Navigation reflects meaningful user tasks and library contexts, not database tables or implementation modules.

Inspect the current navigation and route definitions before adding destinations. Do not create a top-level navigation item merely because a feature exists.

Live TV belongs with TV. Podcasts is a first-class standalone Library module at `/podcasts/*` alongside Books, Audiobooks, Music, Movies, and Television (sharing audio infrastructure without being modeled as a subtype of Audiobooks or Music).

Keep personal settings separate from instance administration. Permission-filter navigation without relying on it as an authorization boundary.

---

## 13. Books and Audiobooks

Books remain a distinct domain from audiobooks.

An audiobook may be related to a book without being modeled as merely another file format of the book.

A user may possess multiple representations of related content.

For example:

```text
Book (Work — bibliographic identity layer)
├── Expression
│   └── Manifestation
│       └── Representation (EPUB) → file(s)
├── Representation (PDF) → file(s)   [may exist without full WEM chain]
└── Representation (CBZ) → file(s)

Audiobook (separate Work — not another format of Book)
└── Representation → audio file(s)
```

These may be related when metadata indicates they represent the same underlying literary work.

Do not create a hierarchy where deleting the EPUB deletes the book Work or deleting the audiobook deletes the underlying literary work.

Podcasts is a first-class standalone subscription-driven audio module alongside Audiobooks and Music rather than nested under Audiobooks.

### Comics

Comics is a first-class library domain with a distinct `comic` Work and publication-series model. Do not route comic archive or Comics-library PDF registration through Books. A series is not a readable Work; comic pages and scan corrections are scoped to a specific Representation. Comics, Books and Audiobooks use the singular Reading Progress Server and shared ReaderSession/ReaderAdapter architecture. See [V1-SCOPE.md](docs/V1-SCOPE.md) and the Comics maturity tracker for the approved Comics cycle and current acceptance state.

---

### EPUB and Reader

Feylore's ebook reader should use the current Readium Web/TypeScript ecosystem as its primary EPUB foundation rather than implementing EPUB rendering from scratch.

The architecture targets EPUB 3.4 as the forward-looking standard while maintaining compatibility with valid EPUB 3.x publications, including EPUB 3.3.

The internal EPUB architecture must not be designed around only the EPUB 3.3 feature set. It should accommodate evolving EPUB 3.4 capabilities without requiring a reader rewrite.

Readium is responsible for EPUB publication parsing, rendering, navigation, pagination, and standards-oriented reading-system behavior. Feylore owns the application-level reader experience, including authentication, library integration, reading progress, bookmarks, annotations, downloads, offline state, user preferences, and UI.

EPUB Media Overlays are a V1 requirement. Feylore should support synchronized text/audio playback when an EPUB provides Media Overlays.

Read-aloud is a V1 reader capability. Where Media Overlays are available, they should be preferred. Where they are not available, Feylore should provide a TTS-based fallback where the platform permits it.

Do not conflate EPUB Media Overlays, TTS read-aloud, and standalone audiobook playback. They are separate capabilities.

Do not couple the Books domain directly to Readium implementation details. Use an application-level reader abstraction.

## 14. Music

Music is a first-class domain.

Do not model music as a special case of books or generic files.

The domain should support concepts such as:

- artists
- albums
- tracks
- genres
- playlists
- playback
- queue
- favorites
- progress/history
- downloads
- artwork
- metadata

The music player should eventually be capable of behaving like a real media player rather than a generic HTML audio control.

---

## 15. TV and Movies

Movies and TV are distinct media domains.

TV should support:

```text
Show
└── Season
    └── Episode
```

Live TV belongs under TV.

Movies may support collections where appropriate.

Playback state and progress are user-specific.

---

## 16. Photos

Photos are a first-class domain.

Do not force photos into the same browsing model as books or movies.

Photo organization should be optimized for visual browsing, chronology, albums, and privacy.

Avoid assuming that photos are simply "images attached to an item."

---

## 17. TTRPG

TTRPG is a specialized library collection/domain.

PDF is a file format, not a TTRPG domain.

A PDF may belong to a book, TTRPG material, or another domain.

Do not create a generic "PDF library" merely because PDFs are common.

The same underlying file/content may potentially be associated with multiple meaningful library contexts, but this should be implemented carefully to avoid unnecessary performance costs and ambiguous ownership.

---

## 18. Collections and Relationships

Do not assume a strict hierarchy where the product concept is naturally many-to-many.

Examples:

- a book may belong to multiple collections
- a track may belong to multiple playlists
- a work may have multiple representations
- an item may be associated with multiple contextual categories

However, many-to-many relationships should not be introduced indiscriminately.

Consider query performance, indexing, caching, and UX before creating broad polymorphic relationship systems.

Prefer explicit relationships when they provide clearer domain semantics.

---

## 19. Ratings, Favorites, Progress, and History

These are user state, not metadata.

A provider saying a book has a rating does not mean the user rated it.

Keep separate:

- external metadata
- user rating
- user favorite
- reading progress
- listening progress
- watching progress
- history

Do not overwrite user state during metadata refreshes.

---

## 20. Internationalization

The application language is English.

Internationalization should be designed into the application from the start.

Translation strings should be organized by domain/module.

Initial locale structure should support:

```text
en
en-GB
fr
de
```

English is the fallback when a localized string is unavailable.

Translation content should not be generated by the application or automatically invented by AI during implementation.

The project should be structured so that Crowdin or another translation-management service can manage the actual translated strings later.

Avoid hard-coding user-visible strings throughout components.

---

## 21. Testing and Validation

Tests are part of implementation. Test behavior and domain guarantees rather than incidental implementation details.

- Use targeted unit, API, integration and authorization tests for changed behavior.
- Run relevant type checking and lint checks; report any limitations of scoped checks.
- Inspect changed UI at desktop and mobile sizes when browser access is available.
- Test migration changes against appropriate fresh and supported upgrade databases.
- Reserve full-suite validation for merge preparation, explicit requests or changes whose risk genuinely requires it.
- Do not build Docker images or run multi-architecture builds for routine feature changes.
- Leave distribution builds and image security scans to the appropriate CI workflows unless explicitly requested.

### Test isolation

Use fresh isolated databases for full-suite validation. Tests must not access production databases or real user media.

Use unique fixture identities, isolated temporary storage and deterministic cleanup. Close file handles and await asynchronous work before cleanup, including on Windows.

Mock external provider responses and network failures. Real-network integration checks must be explicitly separated from deterministic automated tests.

Never weaken assertions, skip failures or add tag-specific exclusions to manufacture a passing result.

### Critical invariants

- Deleting one representation does not delete unrelated representations.
- Unauthorized users cannot access private activity or files.
- User ratings and overrides survive metadata refresh.
- Provider failure does not make local content inaccessible.
- Read-only storage is not modified.
- Downloads can be removed without deleting source content.

### Failure handling

Investigate failures plausibly caused by the current change. Record unrelated failures with reproduction details and impact; do not begin an unlimited repair cycle.

Report actual commands and results, including failures, skips and checks not run. A passing targeted run is not a passing full suite.

---

## 22. Performance

Do not prematurely optimize everything.

Do establish sound boundaries.

Pay particular attention to:

- large libraries
- filesystem scanning
- metadata ingestion
- search indexing
- artwork
- photo collections
- playback
- downloads
- many-to-many relationships
- background jobs

Avoid designs that require loading an entire library into memory merely to render a page.

Prefer pagination, cursor-based retrieval, filtering, indexing, caching, and asynchronous processing where appropriate.

---

## 23. Security — Foundation Requirement

All external input is untrusted.

Filesystem:

- Never accept an arbitrary filesystem path from a client as an authorization mechanism.
- Never concatenate user-controlled path components into filesystem paths.
- Resolve paths against an explicitly configured storage root.
- Verify the canonical/resolved path remains inside the authorized root.
- Defend against ../ traversal, encoded traversal, alternate separators, symlinks,
  junctions, reparse points, and platform-specific path behavior.
- Do not follow symlinks outside an authorized storage root unless explicitly supported.
- File identifiers should be opaque application identifiers, not filesystem paths.
- Never expose raw filesystem paths through the public API.

File serving:

- Files are served through authorization-aware application endpoints.
- Never expose storage directories directly to the web server.
- Verify authorization before opening/streaming a file.
- Support range requests where appropriate for media playback.
- Prevent arbitrary file reads.

Uploads/imports:

- Use allowlists for supported formats.
- Validate extension, detected media type, and file signature where possible.
- Do not trust client-provided MIME types.
- Apply file-size and request-size limits.
- Use safe generated temporary/storage names.
- Never allow uploaded filenames to determine executable/storage paths.
- Treat archives as hostile input.
- Protect against archive bombs and excessive decompression.
- Extract archives into isolated temporary locations.
- Validate every extracted path before writing it.
- Do not execute uploaded content.

### EPUB security

- Treat EPUB as an untrusted ZIP/container and HTML/XML document.
- Protect against path traversal during extraction.
- Do not allow EPUB resources to escape the publication root.
- Do not allow EPUB content to access arbitrary local filesystem resources.
- Isolate/sandbox active content according to the reader architecture.
- Carefully control external resource/network access.
- Sanitize or isolate content where required by the reading system.
- Preserve EPUB semantics rather than flattening the publication unnecessarily.

### SSRF

- Any server-side URL fetch must go through a centralized outbound-request service.
- Do not allow arbitrary user-provided URLs to be fetched directly.
- Allowlist URL schemes.
- Restrict ports.
- Validate destinations.
- Resolve DNS safely and defend against DNS rebinding/pinning issues.
- Block localhost, loopback, link-local, private, multicast, and other internal
  network ranges unless explicitly required by a trusted integration.
- Revalidate the destination after redirects.
- Prefer disabling redirects for security-sensitive fetches.
- Do not permit file://, gopher://, ftp://, data://, or other unnecessary schemes.
- Apply response-size, timeout, and redirect limits.
- Do not return raw upstream responses blindly to clients.

Rate limiting:

- Rate-limit authentication endpoints.
- Rate-limit password/account recovery.
- Rate-limit metadata/provider requests.
- Rate-limit arbitrary URL/import operations.
- Rate-limit expensive scans and processing jobs.
- Rate-limit file/download endpoints appropriately.
- Apply both per-user and global/system limits where appropriate.
- Avoid rate limits that make legitimate large-library operations unusable.
- Background jobs should have concurrency limits.

Secrets:

- Never expose secrets to clients.
- Never store provider credentials in media metadata.
- Do not log access tokens, passwords, cookies, API keys, or sensitive URLs.

Logging:

- Log security-relevant events.
- Do not log secrets or sensitive file contents.
- Record failed authorization attempts where appropriate.
- Record administrative actions.

---

## 24. Code Quality

Prefer boring, explicit code over clever abstractions.

Do not create abstractions until there is a demonstrated need.

Do not duplicate substantial domain logic merely to avoid creating a shared service.

Use consistent naming.

Keep functions and components focused.

Prefer domain terminology over implementation terminology.

Comments should explain why something exists when the reason is not obvious from the code.

Do not use comments as a substitute for clear code.

---

## 25. Dependency Policy

Do not add a dependency merely because it solves a small problem conveniently.

Before adding a dependency, consider:

- maintenance
- security
- bundle size
- license
- project maturity
- compatibility
- whether the functionality belongs in core code

Major dependency or runtime changes require a deliberate compatibility and maintenance review.

---

## 26. Agent Execution Rules

Agents are implementation assistants, not product owners.

Before changing code, inspect relevant instructions, current implementation and feature documentation. Preserve existing user changes and inspect the working tree before editing.

- Prefer established decisions and identify contradictions.
- Do not silently invent major architectural or product decisions.
- Ask for direction when a consequential decision blocks progress.
- Do not rewrite unrelated code or replace working architecture without a concrete reason.
- Do not generate placeholder functionality that looks complete but is not implemented.
- Do not claim completion or validation beyond observed evidence.
- Do not treat a feature task as release preparation.
- Do not commit, push, tag, publish or perform destructive operations without authorization appropriate to the task.

Keep investigation proportional to the requested work. Stop when the requested task and its appropriate validation are complete. Report blockers and unrelated defects rather than repeatedly expanding scope.

---

## 27. Implementation Discipline

Before implementation, identify the requested outcome, affected boundaries and acceptance criteria. For small changes, keep planning lightweight.

During implementation, reuse existing services and components, preserve unrelated behavior, and keep changes reviewable.

At completion, report:

- What changed and why.
- Relevant tests and checks actually performed.
- Known limitations, failures and unresolved decisions.
- Documentation or backlog changes where needed.

Do not silently expand the task or perform a release validation cycle unless requested.

---

## 28. V1 Scope Authority

`docs/V1-SCOPE.md` is the authoritative product scope document.

If implementation ideas conflict with V1 scope, stop and resolve the conflict rather than silently expanding V1.

A feature may be:

- V1
- V2
- Future
- Explicitly out of scope

Do not treat "interesting" as equivalent to "V1."

---

## 29. Definition of Done

A V1 feature is done when:

- its domain behavior is implemented
- its API is implemented where required
- authorization is enforced
- persistence is correct
- errors are handled
- background work is reliable where required
- metadata behavior is defined
- search behavior is defined where relevant
- mobile behavior is usable
- accessibility has been considered
- tests cover important behavior
- documentation reflects the implementation
- the feature does not violate established domain invariants

A page existing in the browser is not sufficient.

---

## 30. Guiding Principle

When uncertain, ask:

**What would make Feylore a better personal library rather than merely another media dashboard?**

Prefer the answer that preserves coherent domain boundaries, respects the user's files and data, minimizes unnecessary complexity, and produces a calm, useful library experience.

---

## 31. Foundation and Repository Reference

Stack: TypeScript, Fastify 5, Vite 8, React 19.2, React Router 8, PostgreSQL 16, Drizzle and pg-boss. Read package manifests, lockfile, CI and Docker configuration for authoritative runtime and dependency versions.

Commands: inspect package scripts before use. Established commands include `pnpm install`, `pnpm db:migrate`, `pnpm db:seed`, `pnpm dev`, `pnpm test`, `pnpm typecheck`, `pnpm lint`, `pnpm build`.

### Documentation authority

- `AGENTS.md`: engineering rules and cross-domain invariants.
- `docs/V1-SCOPE.md`: approved product scope.
- `docs/ARCHITECTURE.md`, `docs/MEDIA-MODEL.md`: architecture and identity.
- `docs/API.md`, `docs/AUTHORIZATION.md`: API and permission contracts.
- `DESIGN.md`: authoritative visual, theme, iconography, interaction, and motion design contract (replaces `docs/DESIGN-SYSTEM.md`).
- `docs/DEVELOPMENT.md`: development setup and commands.
- `docs/todo.md`: outstanding work, not product authority.
- Feature specifications: detailed behavior within approved scope.

Update the owning document rather than copying requirements into every file. Explicitly approved product changes may supersede older documentation; reconcile conflicts as part of the approved change.

## 32. Deployment and Initialization

The standard production deployment is one unified Feylore container and one PostgreSQL container. The application image includes frontend, API, worker, migrations and supervised runtime processes.

- Preserve graceful shutdown and supervised recovery.
- Keep Compose reverse-proxy agnostic and database ports private by default.
- Use standardized configurable media roots, ingest and persistent storage.
- Do not add mounts per sample item or per user.
- Keep migrations reproducible across build hosts; equivalent line endings must not disguise changed SQL.
- Never edit applied migration semantics to bypass integrity checks.

### Initialization boundaries

Required system initialization creates only necessary system records and is repeatable.

`SEED_MODE=none` is the default. Clean installations contain no sample users or media and use first-run administrator setup.

`SEED_MODE=demo` adds representative sample data once after administrator setup, respects enabled modules and must not recreate deleted sample records on restart. Metadata-only examples must not advertise nonexistent playable files.

Development and test fixtures remain separate from production initialization. Never embed personal data, real credentials or hardcoded administrator passwords in distributed images.

## 33. CI and Releases

Application validation, nightly distribution and stable releases have distinct responsibilities. Inspect actual workflow files before modifying triggers.

- `ci.yml`: application validation with isolated test services.
- `nightly.yml`: nightly distribution, separate from stable publishing.
- `release.yml`: stable version-tag distribution with mandatory validation.

Avoid duplicate publishers and redundant workflow runs. Preserve AMD64 and ARM64 distribution, security checks, SBOM, provenance and installation assets for stable releases.

Do not publish a release or create a release tag without explicit authorization. A version bump does not establish release readiness.

Report release blockers separately from ordinary feature completion. Never imply that a local image build proves publication or that a targeted test run proves CI success.

---
