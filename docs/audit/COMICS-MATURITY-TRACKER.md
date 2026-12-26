# Comics Maturity Tracker

**Status:** In progress; no wave accepted yet  
**Approved plan:** Comics Final Approved Module Maturity Plan (including webcomic discovery and shared publication subscriptions)  
**Baseline:** `fc468fa` remains an ancestor of the current `develop` checkout.

This tracker records implementation evidence. A row is not complete because a schema or screen exists; each wave requires its own behavior, authorization, persistence, tests, documentation and acceptance evidence. The cycle stops before TTRPG begins.

| Wave | Scope | Status | Current evidence / remaining acceptance |
|---|---|---|---|
| A | Comic Works and series, numbering, ComicInfo, WEM, lightweight registration | In progress | Dedicated Works/series/representation registration, fileless Works, external release identity, genre/tag and story-arc membership, plus fractional/alphanumeric issue ordering are implemented. Parsed ComicInfo v2 fields persist as an embedded-source snapshot without page decoding; contributor roles link to shared People. Stronger identity resolution and database integration evidence remain open. |
| B | Library/catalog, discovery, shared subscriptions, metadata, physical ownership, UI | In progress | Membership-scoped catalog/series/arc APIs, external-source deduplication, responsive Home/Library/Series/Arc/issue pages, fileless creation, follow state, confirmed missing-publication catalog CRUD, and shared physical copy/loan routes with detail UI are in place. Shared subscriptions, discovery/providers, grading/acquisition fields, inferred-gap and wishlist workflows, and complete Home/navigation integration remain open. |
| C | Shared reader adapters, page delivery, downloads and archive operations | In progress | Added authenticated membership-scoped CBZ/CBR/CB7 page manifest and page endpoints with bounded extraction and process-local LRU; image and PDF.js adapters render through representation endpoints. Full shared ReaderSession chrome/preferences, adapter behavior tests, lazy dimensions/fingerprints, downloads, archive operations and solid archive benchmarks remain open. |
| D | Reading history, collected editions and reading orders | In progress | Comics now uses the singular representation-scoped progress API and shared reading history, status, occurrence, manual position, bookmarks, annotations and journal services. Membership-scoped collected-edition entries support resolved local Comics and unresolved series/issue references with full/partial/excerpt and page-range data. Coverage propagation, conversion equivalence, continuation, orders and database behavior tests remain open. |
| E | OPDS, portability and shared Feylore integration | Not started | No Comics OPDS contributor or OPDS routes. |
| F | Visual, performance, security and final acceptance | Not started | No representative media matrix, device review, archive benchmark or acceptance run yet. |

## Current changes

- Comic files no longer need to be represented as Book Works in the Comics intake branch.
- Comic numbers retain a display label and sortable fractional/alphanumeric key.
- ComicInfo extraction includes issue metadata and page-level hints without decoding every page.
- ComicInfo v2 fields include alternate numbering, series groups, story arc numbers, cast/team/location/tag labels, notes, review, rating and page hints; supported metadata is attached to story arc membership and local tag records.
- The complete parsed ComicInfo structure is retained on the Comic Work as `comic_info_json`; normalized issue, date, creator, tag, arc and representation page-hint fields remain available to domain queries.
- ComicInfo Writer/Penciller/Inker/Colorist/Letterer/CoverArtist/Editor/Translator values create or reuse shared People and attach role-specific `person_credits` to Comic Works.
- Reading locator/anchor contracts can carry representation-scoped page evidence.
- Schema and source contracts recognize comic Works and Comics Club context.
- Initial list/detail API enforces per-user library membership and distinct Comics read permission.
- Responsive Comics Home/Library/issue detail and series detail screens are reachable through module navigation.
- Series listing and user-scoped follow/unfollow are backed by explicit follows and Comics write permission; only locally visible series are currently discoverable.
- Archive page delivery routes are scoped to a comic Work and active representation and return canonical relative entry identifiers.
- PDF.js and image archive adapters open through Comics representation-scoped endpoints; page locators feed shared representation reading progress.
- Collected-edition, story-arc, follow, relationship, genre and confirmed-missing-issue tables are present; application workflows are not yet implemented.
- Fileless local/physical reference creation and external-source-linked release creation are supported; exact provider identity deduplicates a release to one canonical Comic Work.
- Confirmed missing publications have series-scoped list/add/remove operations and series detail UI. They remain distinct from inferred numbering gaps and user ownership gaps; the current schema treats confirmed entries as shared catalog facts.
- Comic ownership creates user-scoped shared `physical_holdings`, `physical_copies`, and `physical_copy_loans`; Comics detail can register copies, lend/return them, and remove copies while active loans block deletion.
- Collected-edition contents can be listed, added and removed through membership-scoped APIs; the detail UI supports unresolved references. Resolved entries require the referenced comic to be in the user's library. Entries do not yet alter reading progress, stats or continuation.
- The official/primary provider capability and terms review is in [COMICS-PROVIDER-EVALUATION.md](./COMICS-PROVIDER-EVALUATION.md).

## Completion rule

Do not mark Comics mature or commit an acceptance-complete claim until all approved Waves A–F are implemented and the required validation evidence is recorded. In particular, migration validation does not replace isolated database integration tests; EPUB regression checks do not prove visual-format reader acceptance; protocol conformance does not establish real-client OPDS compatibility.
