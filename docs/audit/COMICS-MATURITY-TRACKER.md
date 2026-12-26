# Comics Maturity Tracker

**Status:** In progress; no wave accepted yet  
**Approved plan:** Comics Final Approved Module Maturity Plan (including webcomic discovery and shared publication subscriptions)  
**Baseline:** `fc468fa` remains an ancestor of the current `develop` checkout.

This tracker records implementation evidence. A row is not complete because a schema or screen exists; each wave requires its own behavior, authorization, persistence, tests, documentation and acceptance evidence. The cycle stops before TTRPG begins.

| Wave | Scope | Status | Current evidence / remaining acceptance |
|---|---|---|---|
| A | Comic Works and series, numbering, ComicInfo, WEM, lightweight registration | In progress | Added initial Work/series/representation, collection, story-arc, follow, relationship, genre and confirmed-missing-issue schema, `comic` intake registration and expanded ComicInfo extraction. Creator integration, full identity resolution and database integration coverage remain open. |
| B | Library/catalog, discovery, shared subscriptions, metadata, physical ownership, UI | In progress | Membership-scoped list/detail and series/follow APIs plus initial `/comics/*` Home/Library/Series/detail surfaces are in place. Discovery, external series, subscriptions, metadata providers, physical ownership UI and complete navigation remain open. |
| C | Shared reader adapters, page delivery, downloads and archive operations | Not started | Reading locator has page evidence fields. No image/PDF adapter or representation-scoped delivery endpoint yet. |
| D | Reading history, collected editions and reading orders | In progress at contract level only | Shared page anchors now accept canonical page index, fingerprints and revision evidence. No comic progress/history workflows or collection coverage behavior yet. |
| E | OPDS, portability and shared Feylore integration | Not started | No Comics OPDS contributor or OPDS routes. |
| F | Visual, performance, security and final acceptance | Not started | No representative media matrix, device review, archive benchmark or acceptance run yet. |

## Current changes

- Comic files no longer need to be represented as Book Works in the Comics intake branch.
- Comic numbers retain a display label and sortable fractional/alphanumeric key.
- ComicInfo extraction includes issue metadata and page-level hints without decoding every page.
- Reading locator/anchor contracts can carry representation-scoped page evidence.
- Schema and source contracts recognize comic Works and Comics Club context.
- Initial list/detail API enforces per-user library membership and distinct Comics read permission.
- Responsive Comics Home/Library/issue detail and series detail screens are reachable through module navigation.
- Series listing and user-scoped follow/unfollow are backed by explicit follows and Comics write permission; only locally visible series are currently discoverable.
- Collected-edition, story-arc, follow, relationship, genre and confirmed-missing-issue tables are present; application workflows are not yet implemented.

## Completion rule

Do not mark Comics mature or commit an acceptance-complete claim until all approved Waves A–F are implemented and the required validation evidence is recorded. In particular, migration validation does not replace isolated database integration tests; EPUB regression checks do not prove visual-format reader acceptance; protocol conformance does not establish real-client OPDS compatibility.
