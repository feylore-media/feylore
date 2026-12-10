# Physical Media — Books

## Status and scope

Waves A–C implement personal physical book copies, registration, identifier scanning, and lending. Wave B was accepted at `2eb6084d81a735cf80ba9b8f02360682a5eb869b`. Wave C preserves its identity, ownership, authorization, and availability model. Wave D Goodreads CSV collection import is implemented in the current worktree and remains under validation; tracking is in [todo_physical_media.md](./todo_physical_media.md).

Books are the only supported domain in this wave. Physical registration never creates Files, digital Representations, ingestion jobs, conversions, or media-overlay tasks.

## Identity and personal state

- Work → Expression → Manifestation remains the bibliographic identity layer. A new fileless reference uses the ordinary Books service, search indexing, and WEM records.
- Representation remains an application/storage abstraction, optionally associated with a Manifestation, containing Files. It is not a fourth WEM level.
- One holding per user + Work groups individual physical copies. Each copy independently records a known or unknown Manifestation, format, edition note, location, condition, signed status, signer, copy number, and note.
- Personal attributes and loans remain in the existing physical tables, separate from global metadata. Editing a copy never updates a shared edition.
- Library membership and physical ownership are distinct. Creating a global identity does not grant ownership or library membership to unrelated users.
- Disabling physical management hides management controls without deleting copies or loan history.

## Availability semantics

The default remains **Accessible digital**: the user's library memberships with available digital representations and files.

**My physical collection** (`availability=physical-only`) means all Works the user physically owns, including Works that also have digital representations. The wire value is retained for compatibility; it does not mean physically exclusive availability. `physicalWithoutDigital=true` is the separate physical-exclusive filter.

**Accessible digital and my physical copies** combines accessible digital Works and personal holdings. **All known media** remains the union of the user's library memberships and holdings. It is not an unrestricted global catalog query.

Physical-only Works appear in the owner's physical views, have ordinary usable detail pages, and show no reader action without accessible digital files. The relationship panel accepts the owner's holding as access to its subject; relationship target visibility and broader relationship reconciliation remain unchanged.

## Registration

The existing Add Media destination retains digital ingestion/upload behavior and adds a secondary Register physical copy action when physical management is enabled and the user has `books.read` and `media.physical.manage`. Digital upload independently requires `ingest.write`. Goodreads collection import is a separate Settings feature, not an Add Media upload or a general import wizard.

The contextual book detail action and Add Media use `PhysicalRegistrationDialog`, shared copy fields, and the same atomic registration contract.

1. Enter an ISBN, use a keyboard-emulating scanner, scan with a camera, or enter title/author.
2. Search the local catalog first. This bounded bibliographic lookup includes existing Works and Manifestations; it returns no personal ownership information.
3. Explicitly search enabled metadata providers if needed. This uses `MetadataService.collectCandidates`, the existing provider registry, configuration, cache, outbound-fetch protection, and failure outcomes. No second metadata pipeline exists. The shared registry currently supplies one candidate per provider invocation.
4. Confirm the Work and edition. ISBN matches never automatically merge or select an identity. Multiple special editions can share identifiers.
5. Select an existing edition, leave it unknown, or create edition metadata if authorized. A new fileless reference or manual title without ISBN requires reference-creation permission.
6. Optionally expand personal copy details. Location suggestions are up to 100 distinct locations from the current user's copies; they are not a managed hierarchy.

Provider candidates display their source and the available ISBN/publisher edition hint. Confirmation adopts the displayed title/author as user-confirmed reference input. It does not perform automatic metadata merging or grant metadata-edit permission. Additional provider fields are not silently imported.

The client generates a fresh copy UUID for each intentional registration. The existing copy primary key is the persistent retry key. A per-user advisory transaction serializes registration, and atomically commits/rolls back identity, search indexing, holding, edition, and copy. Concurrent/retried submissions return the same copy; an intentional second copy uses a fresh UUID. A UUID owned by another user returns 404. An unsuccessful response retains the UUID for retry. No additional idempotency table or migration is needed.

### APIs

| Method | Endpoint | Behavior |
| --- | --- | --- |
| POST | `/api/v1/books/physical-registration/search` | `{ isbn?, title?, author?, providers?: boolean }`; returns local candidates and optional provider candidates/outcomes. Requires ISBN or title; at most 30 local Works. |
| GET | `/api/v1/books/physical-registration/locations` | Current user's location suggestions only. |
| POST | `/api/v1/books/physical-registration` | `{ copyId, workId?, reference?: { title, authors }, newEdition?: { label, isbn? }, copy }`; exactly one of Work or reference. Returns `{ copy, workId, slug, created }`, 201 for creation, 200 for retry. |

`copy` contains optional `manifestationId`, `format`, `edition`, `location`, `condition`, `isSigned`, `signer`, `copyNumber`, and `notes`. Shared edition fields and personal edition notes are separate. When a Work has multiple Expressions and no expression evidence is available, a new edition receives an unspecified Expression instead of being attached to an arbitrary translation or revision. Inputs have bounded lengths and identifiers are checksum-validated. Search has a 30-request/minute route limit in addition to existing global and provider limits.

Legacy holding/copy endpoints remain available. The Add Media and contextual workflows use the atomic endpoint instead of the former multi-request registration sequence.

## Goodreads CSV collection import — Wave D

The built-in Goodreads CSV import is available from the user Settings **Imports** tab. It uses the shared collection-import permission and background task infrastructure, stages parsed data temporarily, processes bounded batches, and reports aggregate counts plus limited row numbers. It does not require digital upload permission or create files/representations.

The Goodreads parser is source-specific and separate from persistence. Import first matches local Works/Manifestations using Goodreads source identity, ISBN, then title/author evidence; external metadata candidates are considered only after local matching. Unmatched records can be skipped, created as fileless Works, or deliberately registered as physical copies. The latter is distinct from **Physical ownership**, which must be explicitly enabled to register the export's reported `Owned Copies`; this ownership option defaults off. Both physical paths use existing physical registration and permission boundaries.

Available options control metadata, ratings/reviews, reading history, personal shelves, journal notes, reported physical ownership, overwriting existing personal data, and unmatched-record handling. Standard exclusive shelves map to `finished`, `reading`, and `to_read`; Goodreads read counts create distinct source-idempotent completed occurrences. Dates are imported only when present. Positions, reading sessions, and activity are not fabricated. Repeated imports reuse the same source identities, shelf memberships, journal entries, occurrences, and copy retry IDs.

Personal ratings/reviews remain in their existing services. Custom bookshelves become private personal shelves, and private notes become standalone journal notes. The inspected fixture has no quote-data field. The `Spoiler` and `Bookshelves with positions` fields are not imported. Goodreads publisher, binding, page-count, and publication-year values are retained in the source metadata record, but current canonical Books metadata writes support only title, authors, and ISBN; these other fields are not promoted into canonical Work/Manifestation fields. Text-only reviews remain drafts where the existing review service requires a rating to publish.

The upload endpoint is `POST /api/v1/imports/goodreads`. CSV staging is stored in `goodreads_import_staging` and removed after task completion, with stale staging cleanup as a recovery path. Authorization is rechecked by the worker; reference creation and physical management require their existing permissions in addition to collection import.

## Identifier scanner

`components/scanner/IdentifierScanner` is independent of Books and emits decoded text only. Its strings live in the common localization domain. Books interprets the text using the shared ISBN normalizer and checksum validator.

- ISBN-10 (including X), ISBN-13, whitespace, hyphens, ISBN prefixes, and `urn:isbn:` are supported. Equivalent ISBN-10/13 values are searched together.
- The camera recognizes EAN-13, UPC-A, and QR. A decoded UPC or QR is not necessarily an ISBN. Non-book codes and arbitrary URLs are rejected by the Books consumer, never opened or navigated to.
- Native `BarcodeDetector` is used only when all required formats are reported. Otherwise `@zxing/browser` is dynamically imported. The scanner component itself is lazy-loaded when opened.
- Rear camera is preferred; camera selection and torch appear only where supported.
- Frames are decoded locally. Images are never uploaded. One detection stops scanning; repeated frames cannot register copies. Closing, switching cameras, errors, and unmounting stop streams, including late getUserMedia resolution.
- Permission denial, absent media APIs, and unsupported browsers leave manual entry available.

Native detection is not Baseline across browsers, so native-only implementation would exclude users. ZXing provides the browser fallback. `@zxing/browser` 0.2.1 is MIT; its peer `@zxing/library` 0.23.0 is Apache-2.0 and compatible with the repository's Node 26 runtime. The production build emits the fallback as a separate lazy chunk. Hardware/browser decoding still needs release validation on actual supported phones and cameras.

References: [MDN BarcodeDetector](https://developer.mozilla.org/en-US/docs/Web/API/BarcodeDetector), [ZXing browser implementation](https://github.com/zxing-js/browser).

Camera access requires **HTTPS or localhost**. On an unsecured self-hosted LAN, manual ISBN/title registration remains usable; copy UUID generation does not depend on secure-context-only `crypto.randomUUID`. Keyboard-emulating USB/Bluetooth scanners use the focused ISBN field and Enter, without camera permission. Continuous inventory scanning and generated printable QR labels are deferred.

## Lending

Each copy can be checked out separately with a borrower name, date lent (today by default), optional expected return date, and short private note. A borrower needs no Feylore account. Lending uses the existing `media.physical.manage` boundary; no new permission was added.

The copy shows borrower, lending date, and expected return. Mark returned closes its active loan while preserving history. Location is preserved. The existing partial unique index enforces one active loan per copy, and concurrent checkout returns 409. Existing deletion safeguards protect loaned copies, holdings, and Works.

Existing owner-scoped endpoints are reused:

- `POST /api/v1/books/physical-copies/:copyId/lend` accepts `{ borrowerName, lentAt?, expectedReturnAt?, notes? }` with ISO datetimes.
- `POST /api/v1/books/physical-copies/:copyId/return` closes the active loan.
- `GET /api/v1/books/physical-copies/:copyId/loans` returns private history.

Dates and lengths are validated. The API does not accept a borrower account association for this workflow. Reminders, notifications, contacts, borrower accounts, and shared lending catalogs are outside scope.

## Authorization and privacy

No permission identifiers, default grants, or migrations were added in Wave C.

| Capability | Required permission |
| --- | --- |
| Registration search, locations, existing-Work copy registration | `books.read` + `media.physical.manage` |
| New fileless reference identity | Additionally `media.reference.create` |
| New shared Manifestation metadata | Additionally `books.write` |
| Digital upload | `ingest.write`, independently |
| Checkout/return | Existing `media.physical.manage` + copy ownership |

All mutations use current backend permission grants. Revocation is tested. Personal ownership, locations, copy notes, borrower details, and loan notes remain absent from global candidate metadata and other users' responses. No new export path is introduced.

## Digital reconciliation and follow-up fixes

Ingestion previously matched only identities with digital files. Its existing matcher now also considers the uploader's own physical book holdings with matching title and nonempty author evidence. A unique compatible Work is reused; ambiguous Works require review. It creates a separate digital edition rather than merging Manifestations solely by ISBN. Publication rechecks personal holding access transactionally. Other users' holdings and files are not candidates. Broader Universe/Order/Shelf reconciliation remains Wave E.

The book detail provider previously triggered metadata fetching on every visit, including fileless Works; `/metadata/fetch` returned 404 because there was no file. Both detail and metadata-edit surfaces now wait for file availability, and the hook respects metadata-write permission. A second defect in relationship subject access caused physical-only details to return 403; the owner holding is now accepted. Browser validation reproduced these defects before correction and recorded no resource failures on the corrected settings/book pages. The reported settings-only 404 was not reproduced in the isolated fixture.

## Roadmap and release validation

- Wave A: identity and authorization foundation — accepted.
- Wave B: settings, availability, existing-Work copies — accepted.
- Wave C: registration, scanning, lending — implemented; evidence in [todo_physical_media.md](./todo_physical_media.md).
- Wave D: Goodreads CSV collection import — implemented in the current worktree; validation and commit remain pending. Additional import sources are deferred.
- Wave E: Universe, Order, Shelf, broader identity reconciliation — not implemented.
- Wave F: final 1000+ holding performance, accessibility, privacy, hardware/browser, and regression validation — pending.

Wishlist/acquisition, shared physical collections, managed locations, printable labels, advanced collector features, lending automation, additional media-list import sources, and cross-domain expansion remain V2. Waves E–F are not started.
