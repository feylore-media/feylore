# Reading Progress and Reading History

Feylore is the canonical reading progress server. Clients sync representation-scoped progress, activity, and sessions through platform APIs — they do not own authoritative state independently. Work-level reading status and read history are separate user-owned records.

## Layers

| Layer | Table | Purpose |
|-------|-------|---------|
| Progress | `reading_progress` | Current resume position per user + representation |
| Events | `reading_progress_events` | Accepted progress transitions (audit/history) |
| Activity | `reading_activity` | Atomic telemetry periods (duration + locator snapshot) |
| Sessions | `reading_sessions` | Grouped, qualified reading periods derived from activity |
| Work status | `work_reading_records` | Personal status and pointer to the current reading occurrence |
| Occurrences | `reading_occurrences` | Distinct reads and rereads of a Work |
| Positions | `reading_positions` | Concurrent, source-specific positions within an occurrence |
| Journal | `journal_entries` | Private notes, quotes and highlights, optionally linked to an occurrence and locator |

Progress sync is **independent** of session qualification. A 30-second peek can update progress and record activity without producing a qualified session.

Manual positions and journal edits do not create reading activity or timed sessions.

## Position model

`ReadingLocator` (`src/shared/reading-progress.ts`) remains the native reader resume contract. `ReadingPositionAnchor` (`src/shared/reading-position.ts`) is the shared source-position contract for Work-level occurrences and journal entries. A position preserves its source type/key, Manifestation/Representation where known, resource identifier, native URI fragment, normalized progression, or manual page/chapter/percentage/temporal value.

URI fragments are parsed and serialized with `@storyteller-platform/uri-fragment`. This canonicalizes fragment syntax; it does **not** convert a position between EPUB, audiobook, KOReader, Kobo or physical books. Mapping quality is explicit: `exact`, `mapped`, `approximate` or `independent`. Independent positions can coexist without asserting alignment.

Each occurrence has at most one latest position per source type/key. Native EPUB, audiobook and adapter-provided KOReader/Kobo positions can therefore coexist in one read. URI resource fragments retain native CFI/media-fragment syntax. Manual page or chapter positions remain manual and do not fabricate locators, dates, positions or sessions. The internal source-position service is ready for adapters; external sync endpoints and adapters are not implemented.

EPUB Media Overlays and verified Storyteller CTC text/audio alignments may provide explicit paired-resource evidence. They can support synchronization only for the aligned resources and fragments they establish; neither defines generic cross-format position conversion.

Adapters map client formats at boundaries:

- **Readium adapter** (web reader): Readium `Locator` ↔ `ReadingLocator`
- **KOReader**: no Feylore synchronization adapter is implemented yet; KOSync and `statistics.sqlite3` remain external formats.
- **Kobo**: no synchronization adapter is implemented yet.
- **Hardcover**: existing metadata and rating/review integration does not synchronize reading history or positions.

Server code must not import Readium types. KOReader page/XPath/percentage fields must not shape the domain schema.

## Work-level display

Work-level status is owned by the user's `work_reading_records` row. Every reread is a separate `reading_occurrences` row, and the record points at its current occurrence. Work-level progress displays positions from that occurrence only; it must never select the largest progression or a historical position from another occurrence.

Existing per-representation progress remains authoritative for resuming that particular representation. If a user has legacy representation progress but no Work-level reading record yet, Feylore does not guess which occurrence is current; the representation remains resumable, and a new status or progress update establishes the Work-level record.

Journal entries may be standalone and support owner-scoped editing and deletion. Linked entries retain their occurrence, edition, representation and optional source locator. Existing bookmarks and annotations remain in their current user-state services and are displayed alongside journal entries; ratings and reviews remain separate.

## Session qualification

- `READING_SESSION_QUALIFICATION_SECONDS` (default 300): active duration required to qualify a session
- `READING_SESSION_INACTIVITY_SECONDS` (default 120): gap that ends the current session
- `READING_SESSION_MAX_ACTIVE_BURST_SECONDS` (default 60): cap per activity record

Activity `duration` is untrusted client input. The server validates, caps, and rejects accumulation while the document is not visible (`visibility !== "active"`).

## Sync preference

`user_preferences.progress_sync_enabled` gates progress PUT and activity/session recording. When disabled, mutating endpoints return 403.

## KOReader comparison

KOReader's `page_stat_data` demonstrates the value of retaining primitive, timestamped duration observations and deriving higher-level statistics from them. Feylore adopts that principle while keeping activity and sessions independent from source positions. A future adapter may translate KOReader-native fields into positions and activity; KOReader formats do not define Feylore's internal schema.

## Deferred

- Full KOSync server + KOReader Lua plugin
- Kobo synchronization
- External progress/history synchronization
- Advanced exact/mapped/approximate cross-format alignment; URI fragment parsing alone is not alignment
- Richer reading statistics and charts
- Optional cached aggregate counter tables
