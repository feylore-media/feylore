# Capability Matrix

This matrix tracks implementation and acceptance evidence for the approved Comics maturity cycle. `Partial` means a foundation exists but user-facing behavior or required validation is incomplete.

| Capability | Status | Evidence |
|---|---|---|
| Dedicated comic Work and publication series | Partial | Initial `comics` / `comic_series` tables and intake registration path |
| Fractional and alphanumeric issue numbers | Partial | Shared parser and unit coverage for `0.5`, `1.1`, `1A`, and annual labels |
| ComicInfo v2/Anansi metadata | Partial | Safe field extraction, embedded-source snapshot persistence, normalized creator/tag/arc/page hints; XML-preserving write-back and full spec/round-trip acceptance remain |
| Shared People creator credits | Partial | ComicInfo contributor roles link to canonical People/person credits during intake; provider identity reconciliation and UI acceptance remain |
| WEM, variants, printings and collected editions | Partial | Initial Work → Expression → Manifestation → Representation path and collected-edition entry table; variants, printings and coverage workflows remain open |
| Representation-scoped page corrections and delivery | Partial | Authorized CBZ/CBR/CB7 manifests and bounded page delivery plus representation-scoped PDF access; correction controls, lazy dimensions/fingerprints, and behavior tests remain |
| Physical comics and wishlist | Partial | User-scoped shared holding/copy/loan routes and detail management UI exist; comic grading/acquisition fields and wishlist remain open |
| External-only comics and webcomics | Partial | Fileless Comics and source-linked release identity exist; subscriptions, discovery and provider releases remain |
| Shared publication subscriptions | Not started | Podcast primitives have not been extracted into a publication subscription service |
| Comic catalog API and basic library UI | Partial | Membership-scoped list/detail API and initial Home/Library/detail screens |
| Comic discovery and provider capabilities | Not started | No discovery/provider implementation or provider evaluation note |
| Series follows, story arcs and confirmed missing issues | Partial | Membership-scoped follows and story-arc APIs/UI; confirmed missing catalog entries can be listed, added and removed from series detail; inferred gaps remain separate |
| Image reader and PDF reader adapters | Partial | Image archive and PDF.js adapters render through representation-scoped endpoints; shared ReaderSession chrome/preferences and adapter behavior tests remain |
| Singular Reading Progress integration | Partial | Comic progress, history, bookmarks, annotations and journal use shared services; continuation, external completion semantics and behavior tests remain |
| Collected-edition coverage and crossover orders | Partial | Collection entry APIs support resolved/unresolved and full/partial/excerpt page ranges; coverage propagation and order integration remain |
| Shared OPDS 1.2 / 2.0 / PSE / Progression | Not started | No shared OPDS module or credentials integration |
| Mobile UI and accessibility acceptance | Not started | No Comics UI or reader interaction review |
| Security, performance and final acceptance | Partial | Page authorization and bounded extraction implemented; representative media/device checks, archive benchmarks and final acceptance remain |

See [COMICS-MATURITY-TRACKER.md](COMICS-MATURITY-TRACKER.md) for wave-level status and the completion rule.
