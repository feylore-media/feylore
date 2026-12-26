# Capability Matrix

This matrix tracks implementation and acceptance evidence for the approved Comics maturity cycle. `Partial` means a foundation exists but user-facing behavior or required validation is incomplete.

| Capability | Status | Evidence |
|---|---|---|
| Dedicated comic Work and publication series | Partial | Initial `comics` / `comic_series` tables and intake registration path |
| Fractional and alphanumeric issue numbers | Partial | Shared parser and unit coverage for `0.5`, `1.1`, `1A`, and annual labels |
| ComicInfo v2/Anansi metadata | Partial | Expanded safe XML extraction and page hints; complete field/spec coverage remains open |
| WEM, variants, printings and collected editions | Partial | Initial Work → Expression → Manifestation → Representation path and collected-edition entry table; variants, printings and coverage workflows remain open |
| Representation-scoped page corrections and delivery | Partial | Correction table exists; page manifests, delivery, cache and authorization are not implemented |
| Physical comics and wishlist | Not started | Existing shared service integration remains open |
| External-only comics and webcomics | Not started | No release/catalog service yet |
| Shared publication subscriptions | Not started | Podcast primitives have not been extracted into a publication subscription service |
| Comic catalog API and basic library UI | Partial | Membership-scoped list/detail API and initial Home/Library/detail screens |
| Comic discovery and provider capabilities | Not started | No discovery/provider implementation or provider evaluation note |
| Series follows, story arcs and confirmed missing issues | Partial | Series list/follow APIs and basic series UI; story-arc and confirmed-gap APIs remain open |
| Image reader and PDF reader adapters | Not started | No visual adapters or Comics reader chrome |
| Singular Reading Progress integration | Partial | Page evidence fields added to shared locator/anchor schemas; comic-specific workflows remain open |
| Collected-edition coverage and crossover orders | Not started | No coverage propagation or Comics order integration |
| Shared OPDS 1.2 / 2.0 / PSE / Progression | Not started | No shared OPDS module or credentials integration |
| Mobile UI and accessibility acceptance | Not started | No Comics UI or reader interaction review |
| Security, performance and final acceptance | Not started | No authorized representation page-serving tests or archive benchmarks |

See [COMICS-MATURITY-TRACKER.md](COMICS-MATURITY-TRACKER.md) for wave-level status and the completion rule.
