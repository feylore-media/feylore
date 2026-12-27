# Capability Matrix

This matrix tracks implementation and acceptance evidence for the approved Comics maturity cycle. `Partial` means a foundation exists but user-facing behavior or required validation is incomplete.

| Capability | Status | Evidence |
|---|---|---|
| Dedicated comic Work and publication series | Partial | Initial `comics` / `comic_series` tables and intake registration path |
| Fractional and alphanumeric issue numbers | Partial | Shared parser and unit coverage for `0.5`, `1.1`, `1A`, and annual labels |
| ComicInfo v2/Anansi metadata | Partial | Safe field extraction, embedded-source snapshot persistence, normalized creator/tag/arc/page hints, escaped supported-field XML export, and an XML-preserving merge primitive that retains unknown nodes/attributes; managed archive write-back, backups, restore and full spec acceptance remain |
| Shared People creator credits | Partial | ComicInfo contributor roles link to canonical People/person credits during intake; provider identifiers reuse People and role credits with provenance. Ambiguous creator names stay in the evidence for review |
| WEM, variants, printings and collected editions | Partial | Initial Work → Expression → Manifestation → Representation path and collected-edition entry table; variants, printings and coverage workflows remain open |
| Representation-scoped page corrections and delivery | Partial | Authorized CBZ/CBR/CB7 manifests, bounded page delivery, editable cover/exclusion corrections, and representation-scoped PDF access; lazy dimensions/fingerprints and representative archive acceptance remain |
| Physical comics and wishlist | Partial | User-scoped shared holding/copy/loan routes, detailed copy editing, personal acquisition wishlist and resolved-publication ownership-gap indicators exist; standalone pull-list acquisition views remain |
| External-only comics and webcomics | Partial | Creator RSS/Atom issue and chapter history, dated upcoming releases, original links and explicit fileless acquisition implemented. MangaDex release links include translation language and group. Linked releases share a canonical chapter. Unsupported catalogs remain link-only. |
| Shared publication subscriptions | Implemented | Shared Podcast and Comics identity, autodiscovery, bounded conditional polling, retries, release deduplication and personal follow/alert controls. Focused API, migration and authenticated browser checks passed. |
| Comic catalog API and basic library UI | Partial | Membership-scoped list/detail API and initial Home/Library/detail screens |
| Comic discovery and provider capabilities | Implemented for supported providers | AniList and MangaDex live searches passed. Authenticated desktop and mobile fixture workflows passed. Metron uses personal tokens and attributed metadata with fixture validation only. Comic Vine terms remain unverified. |
| Series follows, story arcs and confirmed missing issues | Partial | Membership-scoped follows/story arcs, confirmed missing catalog entry CRUD, and separately labelled inferred integer gaps; provider discovery, creator feeds and MangaDex releases are available. Standalone ownership-gap review remains |
| Image reader and PDF reader adapters | Partial | Shared ReaderSession/ReaderChrome provide representation-scoped progress restoration, bookmarks, notes, single/spread and continuous horizontal/vertical/webtoon modes, cover-aware spread grouping, LTR/RTL order, fit/zoom, brightness/contrast/grayscale/page gap, crop controls, gestures, tap zones, and global/Comics/series/publication/session preference scopes. Focused adapter behavior passed 10 tests. Wide-page half progression, dimension-aware spread detection, configured prefetch/data saving and authenticated device acceptance remain |
| Singular Reading Progress integration | Partial | Comic progress, history, bookmarks, notes and journal use shared services; next-publication continuation is wired; derived collected-edition completion and coverage statistics remain |
| Collected-edition coverage and crossover orders | Partial | Collection entry APIs support resolved/unresolved and full/partial/excerpt page ranges; direct and derived read coverage is returned without writing constituent records or counting synthetic completions. Read/unread catalog filters treat reliable full coverage as read and leave partial/excerpt/unresolved entries unread; PostgreSQL integration passed. Comic detail reads shared Order context from accessible Shelves; Order-driven continuation and unique statistics remain |
| Shared OPDS 1.2 / 2.0 / PSE / Progression | Not started | No shared OPDS module or credentials integration |
| Mobile UI and accessibility acceptance | Not started | No Comics UI or reader interaction review |
| Security, performance and final acceptance | Partial | Page authorization and bounded extraction implemented; representative media/device checks, archive benchmarks and final acceptance remain |

See [COMICS-MATURITY-TRACKER.md](COMICS-MATURITY-TRACKER.md) for wave-level status and the completion rule.
