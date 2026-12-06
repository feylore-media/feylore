# Publication conversion and validation

Conversion is opt-in Stage 06 work in the existing ten-stage pipeline. It creates a separate, owned artifact; it never upgrades an original in place. The effective policy selects an implementation, compliant-input skipping and `publish-original` or `review` on failure. Source retention remains enabled. PDF and comics keep their original representations.

## Current implementations

| Pair | Implementation and evidence | Remaining work |
| --- | --- | --- |
| EPUB 2 → EPUB 3 conforming to EPUB 3.3 | `@storyteller/epub` **1.1.1**, `Epub.upgrade(source, { outputPath, removeNcx: false })`; registered as `feylore.convert.storyteller`. Generated two-chapter publications preserve reading order, identifiers, navigation, cross-links, PNG, CSS and font bytes. | Representative commercial publisher variants are not certified by these fixtures. |
| EPUB 3 → validated EPUB 3 | Compliant publications skip when policy permits. Forced Storyteller processing preserves the fixture's existing SMIL/audio Media Overlay. | No Media Overlay generation, alignment or editorial TOC restructuring. |
| MOBI → EPUB | No default converter registered. Foliate's existing MOBI parser is the candidate source adapter. | Node DOM adaptation, durable resource/link export and quality acceptance are not implemented. |
| AZW → EPUB | Same candidate for ordinary DRM-free MOBI/KF8 content; extension alone does not establish the underlying format. | No blanket AZW compatibility claim; unsupported content must retain its original. |
| AZW3/KF8 → EPUB | Foliate has a KF8 parser, including skeleton/fragment reconstruction and font/resource access. | Export of Kindle position links, CSS flows, fonts and images into stable EPUB resources needs acceptance evidence. |
| FB2 → EPUB | Existing bounded Feylore FB2 parsing covers validation/metadata. Foliate supplies an existing content-to-XHTML implementation; Storyteller can package its output. | DOM compatibility and preserving notes, nested sections, binaries and internal references need an adapter and tests. |

There is **no Calibre dependency, registration, executable fallback, apt package or source-download build stage** in the default image. A future optional implementation must register through the same contract; it is not part of the current distribution. No new binary parser, generic Palm format, headless browser or universal conversion engine is proposed.

EPUB 3 package documents correctly use `version="3.0"`; changing this attribute alone is not conversion to EPUB 3.3. Storyteller performs the publication upgrade, then the selected conformance validator checks its output. Storyteller 1.1.1 normalizes URN identifiers while retaining an NCX that may still contain the original identifier; the adapter preserves source identifiers through Storyteller's package mutation API. The core also checks identifier and reading-order preservation.

## Calibre-independent feasibility assessment

Inspected [foliate-js](https://github.com/johnfactotum/foliate-js) at commit [`78914aef4466eb960965702401634c2cb348e9b1`](https://github.com/johnfactotum/foliate-js/tree/78914aef4466eb960965702401634c2cb348e9b1). Its upstream package is version `0.0.0`, has no production dependencies, and its documentation warns that the API is unstable with no release. Any adoption needs a pinned revision and preserved MIT notice. It has **not** been added to Feylore's production dependencies.

A direct Node 26 probe of `makeFB2` fails because `DOMParser` is absent; supplying the repository's existing `@xmldom/xmldom` still fails because `document` is absent. Foliate also uses CSS selectors, HTML DOM properties, serialization and blob URLs. The existing XML DOM lacks `querySelector`. MOBI/KF8 share those requirements. This is a concrete integration gap, not evidence that a headless browser is required or that conversion is impossible. A maintained server-side DOM implementation could supply these APIs, but has not been selected or added during this assessment. A custom DOM emulation layer would be an undesirable maintenance burden.

Foliate's display-oriented output needs an export adapter: copy images/styles/fonts into owned manifest resources, replace process-local blob/data/Kindle/file-position references with publication-relative links, preserve ordered sections and navigation, and reject unsupported inputs safely. Its MOBI path assembles decompressed text and FB2 parses the document in memory, so bounded input, heap, expansion and output limits remain necessary even with file-backed source access. No source-format conversion quality is claimed from source inspection alone.

Separately exercised `Epub.create`, `addManifestItem`, `addSpineItem` and `saveAndClose` on Node, with a chapter, identifier, author and navigation document. `epubcheck-standalone` accepted the resulting publication with zero errors/warnings. This proves publication creation is available without Calibre; it does **not** prove MOBI/KF8/FB2 conversion. EPUB upgrading is ready; FB2 is the smallest next content adapter, followed by ordinary reflowable MOBI and KF8. Reliable export and representative fixtures remain implementation work, not an external technical blocker.

## Replaceable conformance capability

The implementation-independent `feylore.publication-validation.v1` contract accepts an owned file/workspace, EPUB format and purpose (`conversion`, future `media-overlay`, or future `manual`). It returns valid/invalid/unavailable/failed/cancelled outcomes, bounded diagnostics and counts, validator/engine versions, duration and peak RSS. An unavailable or failed validator never makes a publication valid.

The bundled plugin `feylore.validate.epubcheck-standalone` pins **`epubcheck-standalone@5.3.0-build3`**, engine **5.3.0**, and uses its file-backed source plugin. Package imports, configuration and result mapping live under `src/server/modules/ingest/validators/epubcheck-standalone/`. One configured primary is selected; implementations are not chained. Adding a future validator requires registration/configuration, not pipeline branches. No Java runtime, JARs or `@likecoin/epubcheck-ts` integration is included.

Validation is offline in an isolated child process with outbound fetch disabled, a default 30-second timeout, 512MiB JavaScript heap and bounded file/workspace usage. Abort, parent loss and timeout terminate the processor. Mandatory archive inspection, CRC/integrity checks, ownership, storage verification and publication authorization remain core safety gates outside the plugin. Future manual-validation routes and Media Overlay production are not implemented here.

## Execution, storage and recovery

`ingest.convert` uses the same item, policy snapshot, dispatch identity, execution leases/fences and pipeline checkpoints. Its independent `publication-conversion` resource admits one heavy job instance-wide, leaving ordinary ingestion capacity available. Normal ingestion yields at Stage 06; heavy execution resumes valid stages. Pauses, cancellation and retry use existing job controls.

Workspaces reserve shared temporary capacity and free space before conversion. Verified outputs record producer attempt, converter contract/implementation/runtime version, effective configuration, source identity/hash evidence and validator results. Retry verifies and reuses a completed output after a killed worker; stale owners cannot commit authoritative results. Failed outputs are cleaned only within confirmed owned staging.

Original publication transactionally creates an ordinary artifact-backed derived ingestion item. Its ten stages perform verified storage and publication against the original canonical identity, producing another Representation without another Work. Artifact references and existing publication idempotency prevent duplicate children. Temporary conversion output survives until the child's publication/cleanup. External/read-only sources require an explicitly authorized managed derivative destination and opt-in external conversion; they are never rewritten.

## Footprint, licensing and acceptance

Measured installed files (not compressed download or incremental image growth):

| Component | Installed bytes | Licensing |
| --- | ---: | --- |
| Storyteller 1.1.1 | 501,484; resolved dependency closure 10,735,292 across 30 packages, including dependencies already shared by Feylore | MIT; retain dependency notices |
| epubcheck-standalone 5.3.0-build3 | 21,555,789 across 33 files, no runtime package dependencies | BSD-3-Clause; bundled `LICENSE` and `THIRD-PARTY-NOTICES.txt` retained and checked during image build |
| Foliate assessment files | 84,873 for `mobi.js`, `fb2.js`, package manifest, README and license at the pinned revision | MIT; assessment only, not a measured installed production dependency |

Windows x64 / Node 26.12.1 cold validation of the small EPUB fixtures took approximately 5.7–6.3 seconds with roughly 520–521MiB peak child RSS. The separate Storyteller creation probe validated in 5.90 seconds at 524.8MiB peak process RSS. These are practical cold checks on a development host while other builds ran, not throughput claims. The 512MiB setting limits JS heap, not total RSS.

`tests/ingestion-conversion.test.ts` uses isolated PostgreSQL and real pg-boss workers: EPUB 2 upgrade; EPUB 3/3.3 conformance and compliant skip; existing Media Overlay/resource preservation; invalid/missing resources; explicit timeout/cancellation; optional fallback/required review; unsupported FB2 conversion with retained original; read-only/hash-disabled source and authorized derivatives; killed owner/restart, verified-output reuse, fencing and independent heavy admission. Windows: **8/8 passed**. Linux Docker amd64 (Node 26/bookworm, non-root UID 1000, isolated PostgreSQL 16 and internal network, 2GiB application limit): **8/8 passed**, 106.61 seconds total. A separate compiled-production converter/validator check passed offline in 5.89 seconds at 754.5MiB peak validator RSS; the Linux suite logged 6.86 seconds / 772.9MiB for its first EPUB 2 check. The default image check confirmed no `ebook-convert`, `calibre` or `java` executable. Arm64 was not executed.

`tests/publication-validation.test.ts` tests single-primary replacement and unavailable/execution-failed results without production alternative validators. Generated publications are temporary test fixtures, not production seed data. The fixture's Abel font includes its OFL notice.

Reproduction: `pnpm exec vitest run --config vitest.integration.config.ts tests/ingestion-conversion.test.ts` with `TEST_DATABASE_URL`/`DATABASE_URL` pointing to an isolated migrated PostgreSQL database. The `conversion-validation` Docker target includes test source and uses the production runtime tools; the default `production` target excludes test/dev source. Set its database URLs to an isolated PostgreSQL container on an internal network to demonstrate offline execution. Native Windows needs Node and the npm packages, with no Calibre or Java installation.

Remaining: implement and validate Calibre-independent non-EPUB adapters before claiming their conversion support; broader publisher quality fixtures; Linux arm64 execution; configurable processor admission beyond the current independent fixed heavy limit. No physical/network-filesystem or comprehensive format compatibility claim is added by this wave.

Validation commands also passed: targeted unit registry/format/validator tests (9), ingestion/policy regressions (9), shared execution regressions (8), app/server typechecks, scoped ESLint and the 84-entry migration journal check. Initial execution regression failed because it was selected before migration on a fresh database; all eight tests passed when rerun against the migrated database. The first Linux test-runner startup failed on a root-owned cache directory; the acceptance target now copies its dev dependencies with node ownership and runs successfully as node. Earlier Calibre experiment failures are superseded by removing that backend, not claimed as passing conversion support. No full repository suite or ARM build was run.
