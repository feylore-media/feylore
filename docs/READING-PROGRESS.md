# Reading Progress, Reading History and Synchronization

## Purpose

Feylore is a self-hosted reading progress and reading history server. It provides a canonical, user-scoped record of accepted reading state across native readers, external applications, devices, physical publications and third-party reading services.

Users may use Feylore as their primary reader, as a synchronization server for external readers, as a reading history and journal application, or as a combination of these roles.

Feylore does not require exclusive ownership of reading state. External applications may maintain independent local state and synchronize according to user-defined policies.

Canonical server state does not imply a single universal locator, mandatory synchronization, or automatic equivalence between publications.

## Architectural principles

- Reading progress, reading history, activity, sessions and journal content are independent concerns.
- Reading state is owned by the user.
- Native source positions are preserved without lossy conversion.
- Multiple source positions may coexist within a reading occurrence.
- Position conversion requires explicit evidence.
- External protocols are implemented through adapters.
- Synchronization direction and data categories are independently configurable.
- Synchronization must be idempotent, privacy-preserving and resistant to feedback loops.
- Offline clients and delayed updates are supported.
- No external service is required for local synchronization.

## Reading domain

| Layer | Table | Purpose |
|---|---|---|
| Progress | `reading_progress` | Current resume position per user and representation |
| Events | `reading_progress_events` | Accepted progress transitions |
| Activity | `reading_activity` | Primitive duration observations and locator snapshots |
| Sessions | `reading_sessions` | Qualified reading periods derived from activity |
| Work status | `work_reading_records` | Personal status and current occurrence |
| Occurrences | `reading_occurrences` | Distinct reads and rereads of a Work |
| Positions | `reading_positions` | Concurrent source-specific positions |
| Journal | `journal_entries` | Private notes, quotes and highlights |

Progress synchronization is independent of session qualification.

A brief reading period may update progress without producing a qualified session. Manual position changes, journal edits and imported progress do not create timed reading activity.

### Comics publication coverage

Comics uses the same representation-scoped progress and user-scoped occurrence records. Direct publication completion comes from the user's completed reading occurrence or finished Work status. Full, resolved collected-edition mappings derive read/unread state only for a user who can access the completed collected edition and the constituent. Partial, excerpt and unresolved entries never complete a constituent. A direct completion takes precedence in presentation, while the source collected edition remains available as evidence.

Derived coverage is computed from current mappings. Adding, correcting or removing an entry changes completion, series summaries, unread filters, Orders and unique-publication statistics without writing a constituent occurrence or synthetic session. Progress equivalence between converted representations remains separate from publication coverage. Stored page ranges are not promoted to full coverage unless the collection entry explicitly has reliable `full` semantics; no page visits or duration are inferred from a range or locator jump.

## Publication identity

Reading synchronization must distinguish Work, Expression, Manifestation and Representation identity.

A shared Work does not establish positional equivalence between its editions, translations, adaptations or representations.

External identifiers, file fingerprints and publication metadata may assist identity resolution. Ambiguous identities must remain unresolved until sufficient evidence or an explicit user decision establishes the relationship.

External reading records may exist without an accessible digital representation.

## Position model

`ReadingLocator` remains the native reader resume contract.

`ReadingPositionAnchor` is the shared source-position contract for reading occurrences and locator-linked journal content.

Positions may retain:

- Source application, connection and device identity.
- Manifestation and Representation identity.
- Native locator format, version and value.
- Resource identifiers and content fingerprints.
- URI fragments.
- Resource and publication progression.
- Text anchors and normalized text offsets.
- Structural references.
- Page and temporal positions.
- For page positions: the zero-based representation page index, resource ID, optional byte fingerprint, printed page label, source content revision, and normalized within-page offset. Display page number and total remain presentation values.
- For image/PDF comic positions: `pageHalf` identifies the left or right half of a wide page without creating a second page identity. Both halves retain one canonical page index and report fractional publication progression; `viewportOffsetY` restores the vertical position within a continuous page. A null half/offset explicitly clears a previous subpage position when navigating to a whole page.
- Content revision information.

Fields are optional according to source capabilities.

Native source positions must be preserved even when converted positions are available.

URI fragments are parsed and serialized using `@storyteller-platform/uri-fragment`. This provides consistent fragment handling but does not establish cross-format positional equivalence.

EPUB CFI is a supported native locator format, not Feylore's universal position standard.

KOReader XPointer, Readium Locator, Kobo-specific positions, physical page references and external percentage-based progress are interpreted through adapters.

Server domain code must not depend on external reader-specific types.

## Position resolution and conversion

A shared position conversion service resolves source anchors against target representations.

Conversion strategies may include:

1. Compatible native locator resolution.
2. Verified resource alignment.
3. Resource fingerprint and normalized offset matching.
4. Text-anchor matching.
5. Structural and edition-specific mapping.
6. Approximate progression-based conversion.

Conversion results carry their mapping quality, supporting evidence, source and target content revisions, and conversion strategy.

Supported mapping qualities are:

- `exact`: equivalent location verified.
- `mapped`: location established through supported alignment or matching evidence.
- `approximate`: estimated target location.
- `independent`: no reliable positional relationship established.

Mapping quality applies to a particular source-to-target relationship.

Approximate conversion must not silently replace a more precise native resume position.

EPUB Media Overlays and verified Storyteller CTC alignments may provide explicit text/audio mapping evidence. Their applicability is limited to the resources and intervals they align.

Conversion should be demand-driven. Expensive mapping and indexing must not be mandatory ingestion stages.

## Reading occurrences and Work-level display

Every distinct read or reread is represented by a reading occurrence.

The user's Work reading record identifies the current occurrence.

Work-level progress is derived only from positions belonging to the current occurrence. Historical positions must not be selected simply because they contain a larger percentage.

Each occurrence retains the latest position for each defined source identity.

Representation-scoped progress remains authoritative for resuming that representation.

Independent positions may coexist without implying alignment.

External completion updates must not automatically complete a different occurrence or create duplicate reading history.

When legacy representation progress exists without a Work reading record, Feylore must not invent historical occurrences or dates.

## Synchronization architecture

External synchronization is implemented through a shared synchronization engine and protocol-specific adapters.

Adapters translate external authentication, identifiers, locator formats and operations into Feylore's internal contracts.

The synchronization engine owns:

- Connection and capability management.
- User-defined synchronization policies.
- External identity resolution.
- Change tracking and incremental synchronization.
- Idempotency and duplicate prevention.
- Conflict resolution.
- Position conversion coordination.
- Outbound delivery and retry handling.
- Synchronization provenance and operational history.

Reading domain services remain responsible for validating and accepting reading-state mutations.

Adapters must not bypass domain permissions or write directly into reading tables.

## Synchronization direction

Each connection supports the applicable synchronization modes:

| Mode | Behavior |
|---|---|
| Disabled | No synchronization |
| Import only | External service to Feylore |
| Export only | Feylore to external service |
| Bidirectional | Import and export |

Direction may be configured independently for supported data categories.

Disabling synchronization stops future exchange without deleting accepted local reading history.

Initial imports, historical backfills and ongoing synchronization are separate operations. Enabling an integration must not implicitly authorize exporting all existing personal data.

## Synchronization capabilities

Integrations may independently support:

- Reading positions.
- Reading status.
- Reading occurrences and history.
- Reading activity.
- Reading sessions.
- Bookmarks.
- Highlights and annotations.
- Quotes and journal content.
- Ratings and reviews.

Unsupported capabilities must not be simulated by fabricating domain records.

An integration's declared capabilities determine which settings and operations are available to the user.

## Conflict resolution

Synchronization must accommodate offline clients, delayed delivery, concurrent reading, intentional backward movement and repeated updates.

Accepted changes should retain source identity, observation time, receipt time, provenance and revision information where available.

The server must not rely exclusively on maximum progression or arrival-order last-write-wins.

Conflicting source positions may coexist.

Automatic reconciliation is permitted when sufficient evidence establishes the appropriate target state. Otherwise, Feylore preserves the independent positions and may request a user decision.

Explicit user corrections must be distinguishable from passive client observations.

Deletion and correction operations must not be undone by stale external updates.

## Idempotency and propagation

Imported changes must not be repeatedly re-exported to their origin as new changes.

Synchronization uses stable external event identifiers, internal revisions, receipts, cursors and adapter-specific reconciliation where supported.

Outbound changes should be durably recorded and retried without duplicating reading records.

Propagation to another authorized integration is permitted only when its synchronization policy allows the relevant data category.

External failures must not prevent local reading or local progress persistence.

## Activity and session qualification

Reading activity consists of primitive, timestamped duration observations.

Sessions are derived from accepted activity.

Current qualification settings:

- `READING_SESSION_QUALIFICATION_SECONDS`: default 300.
- `READING_SESSION_INACTIVITY_SECONDS`: default 120.
- `READING_SESSION_MAX_ACTIVE_BURST_SECONDS`: default 60.

Native client duration is untrusted input and must be validated and capped.

Activity accumulation is rejected when the native document is not active.

External activity imports require adapter-specific validation, provenance and duplicate prevention.

Overlapping activity from multiple devices must not blindly accumulate into inflated reading duration.

Imported historical statistics that cannot be represented faithfully as primitive observations must remain distinguishable from native activity.

Progress changes alone never create reading duration or qualified sessions.

## Journal and annotations

Journal entries remain private, user-owned records.

Entries may be standalone or linked to a reading occurrence, Manifestation, Representation and optional position anchor.

Bookmarks and annotations retain their existing domain services.

The shared position conversion service may resolve locator-linked content across representations without altering the original anchor.

External journal, highlight and annotation synchronization requires explicit authorization.

Ratings and reviews remain separate domain records.

## Preferences and access control

The existing `user_preferences.progress_sync_enabled` preference currently gates native progress mutations and activity/session recording.

The future synchronization architecture introduces separate external connection and capability policies.

Native progress persistence, external synchronization and activity collection should have independently defined controls.

Administrators may enable or disable integration types.

Users authorize their own external connections, permitted data categories and synchronization direction.

Credentials are scoped, securely stored and revocable.

Synchronization does not authorize media access, cross-user data access or federation.

## Performance

Synchronization should operate incrementally and use bounded processing.

Position conversion is performed on demand or through explicitly requested preparation.

Reusable resource fingerprints, normalized text representations and conversion results may be cached.

Caches must be invalidated when relevant publication content changes.

External outages, authentication failures and rate limits must not block local reading operations.

Full-library alignment and indexing are not prerequisites for using Feylore as a progress server.

## Adapter roadmap

### Native Feylore and Readium

Maintain the native reader resume contract and Readium boundary adapter.

Extend native anchors with additional evidence where available.

### KOReader

Support the KOSync protocol for compatible progress synchronization.

Preserve KOReader-native XPointer positions.

Evaluate a separate Lua plugin for richer position anchors, activity, bookmarks and annotations.

Treat `statistics.sqlite3` as an external import format, not an internal schema.

### Storyteller

Retain shared URI fragment handling.

Evaluate compatible progress exchange and reuse verified text/audio alignment evidence.

### Kobo

Evaluate device synchronization, identity resolution and native position translation independently of the core reading domain.

### Hardcover

Extend existing integration capabilities to supported reading status, position and reading-history operations.

Keep external account state and source provenance explicit.

### Other applications and services

Provide documented, versioned synchronization contracts so external applications can integrate without depending on Feylore's database schema or native frontend.

## Settings destination and reconciliation

Personal progress synchronization controls live at `/settings/progress-sync` under **Media & Sync**.

- **Reader** (`/settings/reader`) and **Playback** (`/settings/playback`) remain focused on typography/presentation and audio/video playback preferences, linking to Progress Sync rather than duplicating sync toggles.
- **Native progress recording** (`PATCH /api/v1/settings/reader` `progressSyncEnabled` and `PATCH /api/v1/settings/playback` `progressSyncEnabled`) is kept distinct from external synchronization adapters and preserves existing preference storage and behavior.
- **Per-integration sync policies** follow four explicit modes once external adapters are implemented: `disabled`, `import_only`, `export_only`, and `two_way`. No placeholder adapters or unsupported synchronization modes are exposed in the UI prior to implementation.
- **Locator & identity alignment:** External sync policies must reconcile Readium locators, `@storyteller-platform/uri-fragment` URI fragments, WEM Representation identity, monotonic/timestamped progress comparison, mapping quality (`exact | mapped | approximate | independent`), and conflict resolution before expanding external adapter controls.

### Outstanding architecture work before expanding external synchronization

1. Generalized synchronization engine with idempotent cursor/checkpoint tracking and feedback-loop prevention.
2. Per-integration policy persistence (`disabled | import_only | export_only | two_way`) scoped to user + authorized connection.
3. Demand-driven position conversion service bridging Readium locators, URI fragments, and adapter-native anchors without overwriting exact native resume positions with approximate conversions.
4. Deterministic conflict resolution policy (occurrence-scoped, explicit user-visible conflicts rather than silent overwrite).
5. First-party adapter implementations (KOReader KOSync, Kobo, expanded Hardcover reading sync) behind the integration boundary.

## Implementation status

The current foundation includes representation-scoped progress, progress events, reading activity, qualified sessions, Work-level reading records, reading occurrences, source-specific positions, journal entries and URI fragment normalization.

### Supported conversion capabilities & remaining limitations

**Supported today:**
- **Readium locators & Storyteller URI fragments:** Native EPUB Readium locators (`href`, `cfi`, `progression`, `totalProgression`) and `@storyteller-platform/uri-fragment` fragments (`#epubcfi(...)`, `#t=...`, etc.) are parsed, normalized, and preserved without lossy conversion.
- **Representation-scoped positions:** Each Representation (EPUB, PDF, Audiobook M4B/multi-file, Comic archive/PDF) retains its own authoritative `reading_progress` row and `reading_positions` anchor within the active `reading_occurrence`.
- **Coexistence without silent overwrite:** Native reader/player positions, external positions, and manual physical page positions coexist on the same occurrence with explicit `mappingQuality` (`exact | mapped | approximate | independent`).
- **Temporal & chapter/track preservation:** Audiobook playback positions remain temporal (`seconds` / `positionSeconds`) and chapter-aware; verified representation lineage (such as Comics CBZ write-back/conversion) shares canonical progress only when exact equivalence is established.

**Remaining limitations (deferred outside this cycle):**
- **No automatic cross-format or cross-edition position conversion:** Switching from an EPUB to a PDF, from one EPUB edition to another, or from a Book to an Audiobook does **not** automatically convert or overwrite the target representation's position; approximate percentage alignment is never promoted to an exact resume position.
- **External synchronization connectors:** The generalized synchronization engine, KOReader KOSync endpoints, Kobo device sync, and expanded Hardcover reading-sync connectors remain architectural targets rather than active endpoints.

## Deferred and optional capabilities

- Advanced cross-edition and cross-format alignment.
- Rich external annotation synchronization.
- Additional device and service adapters.
- Historical activity reconciliation.
- Richer reading statistics and charts.
- Optional aggregate counter caches.
- Public interoperability specifications.
