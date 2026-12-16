# Shared Orders

Orders are shared, revisioned sequences of portable media references. They are
independent of Shelves, Universes and Clubs; those contexts associate and present
Orders without owning a second copy of their sequence.

## Model and boundaries

- An Order has an owner, a portable ID, immutable numbered revisions and
  separately managed Shelf or Club associations.
- Each revision contains ordered entries with stable entry IDs, optional notes,
  optional entries, alternatives, groups and source attribution.
- A reference may remain unresolved. Importing an Order never creates library
  Works, representations or files.
- Local resolution is user-scoped. Search suggestions are filtered through the
  viewer's library membership; resolving an entry requires an explicit choice.
  A viewer without access sees an unavailable reference rather than the
  resolved local subject ID.
- Context managers may manage their Shelf or Club association, but that does
  not grant permission to edit the source Order. Owners and explicitly granted
  editors manage Order revisions.
- Shelf cloning may optionally create a new, independent Order owned by the
  cloning viewer. It copies only source Orders the viewer is authorized to
  read, keeps portable and unresolved references and advanced entry properties,
  and redacts inaccessible local resolutions and private annotations. The new
  Order begins at revision 1 and is associated only with the corresponding
  cloned Shelf. Source permissions, Club associations and schedules are not
  copied; existing Club schedules retain their pinned source revision.
- Updates require `expectedRevision`; a stale update conflicts rather than
  overwriting newer content. Stable entry IDs are retained when references
  remain the same.

Orders do not introduce completion or progress tracking. Existing completion
information may be shown only where a reliable shared source exists.

## Editing and matching

Shelves and Universe shelves expose their associated Orders in an Orders tab.
The editor offers:

- **Visual:** add media from the viewer's library search, reorder and remove
  entries, edit basic reference fields, and choose among accessible resolution
  candidates.
- **Plain text:** numbered or Markdown lists, one title per line, and optional
  `title | domain | year` disambiguation. TV episodes can use
  `title | TV | S01E01`. Applying text preserves advanced fields for entries
  matched to existing references where possible.
- **YAML:** portable export, validation and match preview, followed by
  revision-checked save. This is the lossless editing mode for advanced entry
  properties.

Search and match previews do not imply resolution. The user must select a
candidate explicitly. Ambiguous and unresolved references remain in the Order.

## Portable YAML v1

The document schema is versioned and strict. It contains portable Order
metadata, stable portable entry IDs, source attribution and media-reference
fields. It excludes local database IDs, permissions, association IDs and local
resolution state.

```yaml
schema_version: 1
kind: media_order
id: percy-jackson-reading-order
name: Percy Jackson Reading Order
type: publication
source:
  name: Community
entries:
  - id: lightning-thief
    title: The Lightning Thief
    domain: book
    creator: Rick Riordan
    release_year: 2005
    optional: false
    alternatives:
      - title: The Lightning Thief audiobook
        domain: audiobook
```

YAML parsing rejects multiple documents, duplicate keys, aliases, unknown
properties, duplicate entry IDs and documents larger than 1 MB. Import provides
a viewer-scoped match preview before creating an Order. Creating from YAML
requires an explicit Shelf or Club association; the imported portable ID is
preserved and conflicts are reported.

## Club schedules

A Club schedule may consume an Order only when that Order is associated with
the Club and visible to the moderator creating the schedule. The schedule pins
the current Order revision by default (or an explicitly selected accessible
revision). Each generated occurrence stores a stable entry reference and the
pinned revision number. The schedule still owns cadence, timing and discussion
generation; the Order remains the sole owner of entry sequence. Editing the
Order later does not silently alter an active schedule.

## API surface

- `GET /api/v1/orders` lists accessible Orders, optionally filtered by Shelf
  or Club.
- `POST /api/v1/orders`, `GET /api/v1/orders/:id`, `PATCH
  /api/v1/orders/:id`, and `GET /api/v1/orders/:id/revisions` create, read and
  revise Orders.
- `GET /api/v1/orders/:id/export` exports a selected immutable revision.
- `POST /api/v1/orders/import/preview` previews portable references;
  `POST /api/v1/orders/import` creates an associated Order.
- `PUT /api/v1/orders/:id/yaml` saves a YAML revision with optimistic
  concurrency and an immutable portable ID.
- `GET /api/v1/orders/:id/resolution-preview` and
  `POST /api/v1/orders/:id/entries/:entryId/resolve` preview and explicitly
  apply local matches.
- Association, editor-grant and archive routes manage lifecycle separately
  from Order content.

## Current implementation boundary

The foundation supports user-curated Orders, portable YAML, plain-text editing,
local search and Club schedule pins. Automatic publication/release-order
generation from metadata, hierarchy/segment formats beyond current entry
groups, bulk merge/replace policies, and richer completion presentation remain
separate work. Shared fictional Timelines are a distinct planned capability.

The current Shelf/Universe association and Work-detail contextual discovery
boundary is recorded in the Wave D5 section of [universes.md](./universes.md);
the cross-wave query and release audit is in
[SHELF-WAVE-E0-RECONCILIATION.md](./SHELF-WAVE-E0-RECONCILIATION.md).
