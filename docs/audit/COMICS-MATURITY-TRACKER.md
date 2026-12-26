# Comics Maturity Tracker

**Status:** In progress; no wave accepted yet  
**Approved plan:** Comics Final Approved Module Maturity Plan (including webcomic discovery and shared publication subscriptions)  
**Baseline:** `fc468fa` remains an ancestor of the current `develop` checkout.

This tracker records implementation evidence. A row is not complete because a schema or screen exists; each wave requires its own behavior, authorization, persistence, tests, documentation and acceptance evidence. The cycle stops before TTRPG begins.

| Wave | Scope | Status | Current evidence / remaining acceptance |
|---|---|---|---|
| A | Comic Works and series, numbering, ComicInfo, WEM, lightweight registration | In progress | Added initial Work/series/representation schema, `comic` intake registration, expanded ComicInfo extraction and numbering parser. Missing collection/arc/follow/catalog tables, creator integration, full identity resolution and DB integration coverage. |
| B | Library/catalog, discovery, shared subscriptions, metadata, physical ownership, UI | Not started | Comics currently has no owned catalog API or `/comics/*` experience. |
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

## Completion rule

Do not mark Comics mature or commit an acceptance-complete claim until all approved Waves A–F are implemented and the required validation evidence is recorded. In particular, migration validation does not replace isolated database integration tests; EPUB regression checks do not prove visual-format reader acceptance; protocol conformance does not establish real-client OPDS compatibility.
