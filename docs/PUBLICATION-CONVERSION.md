# Publication conversion and validation

Stage 06 converts a publication only when the effective versioned policy selects a compatible registered converter. The original remains a usable, retained representation. A successful conversion creates an owned derivative ingestion item and attaches its validated EPUB as another Representation of the same canonical Work. Conversion never rewrites the source. Unsupported or failed inputs retain the original and receive an explicit outcome under the configured `publish-original` or `review` failure policy.

## Supported pairs

| Source → target | Bundled converter | Scope |
| --- | --- | --- |
| EPUB 2 → EPUB 3.3 | `feylore.convert.storyteller`, Storyteller 1.1.1 | Upgrades package structure and preserves reading order, identifiers, resources and existing Media Overlays in the tested fixture. Compliant EPUB 3 may skip. |
| FB2 → EPUB 3.3 | `feylore.convert.foliate` | Ordinary DRM-free FB2, including tested nested sections, linked notes, internal references and an image. |
| MOBI → EPUB 3.3 | `feylore.convert.foliate` | Ordinary DRM-free reflowable MOBI content. |
| AZW → EPUB 3.3 | `feylore.convert.foliate` | AZW files whose underlying content is supported MOBI/KF8; extension alone is insufficient. |
| AZW3/KF8 → EPUB 3.3 | `feylore.convert.foliate` | Ordinary DRM-free reflowable KF8, including tested chapter navigation and CSS. |

PDF, comics, DRM-protected, malformed and other unsupported publication formats are not converted by these plugins. Broad publisher and legacy format compatibility, Media Overlay generation, editorial TOC reconstruction and validator performance tuning remain outside this work.

## Converter boundary and export contract

Foliate-js `fb2.js` and `mobi.js` are bundled under `src/server/modules/ingest/converters/foliate/` at pinned upstream commit [`78914aef4466eb960965702401634c2cb348e9b1`](https://github.com/johnfactotum/foliate-js/tree/78914aef4466eb960965702401634c2cb348e9b1), with its MIT notice. The bounded plugin supplies `linkedom@0.18.15` for server-side DOM operations. It uses Foliate's publication sections, TOC, metadata, cover and resource URLs; it does not implement a Palm/FB2 binary parser. The adapter materializes a `PublicationExport` containing metadata, ordered chapter documents and linearity, hierarchical navigation, image/style/font resources and cover bytes. It resolves notes, internal references, Kindle positions and process-local resource URLs into stable EPUB-relative links, then packages them with Storyteller `Epub.create`, manifest, spine and cover APIs. Unresolvable references and unsupported resources fail explicitly. No Calibre, Java, Chromium or browser runtime is installed for conversion.

Each converter declares its supported source and target formats, implementation version, schema, availability and `publication-conversion` resource class in the existing capability registry. Stage 06 and ingestion profile controls filter choices by format; the server rejects unsupported pairs. Effective policy previews and active-item snapshots use the existing processing contracts. Resource admission is inherited from shared resource configuration; no converter settings store or separate administration page was added.

## Validation, ownership and execution

Generated EPUBs are checked with the bundled `feylore.validate.epubcheck-standalone` plugin (`epubcheck-standalone@5.3.0-build3`, engine 5.3.0). An unavailable, failed or invalid validator never makes an output publishable. Mandatory archive integrity, CRC, storage ownership, artifact provenance and publication authorization remain core gates outside the converter. The validator runs offline in a bounded child process. The converter's section count, resource count and aggregate bytes are bounded in addition to the processor's time, heap and output limits.

`ingest.convert` retains the item's policy snapshot, execution lease/fence and pipeline checkpoint. It uses independent heavy-work admission, owned staging and authorized derivative destinations. A killed owner can recover and reuse a verified output; stale owners cannot commit. The generated item runs the ordinary ten-stage pipeline, including canonical representation attachment and configured source-retention behavior. Read-only or external sources are never modified; conversion requires an authorized managed derivative destination.

## Dependency footprint and evidence

The direct additions are `linkedom@0.18.15` (1,190,822 installed package bytes across 504 files on the development host) and two pinned Foliate source modules (60,223 source bytes) plus the MIT license. These are installed-file measurements, not compressed image growth; linkedom also brings its declared npm dependencies. Storyteller 1.1.1 and epubcheck-standalone 5.3.0-build3 were already bundled. No new executable or operating-system package is needed for these formats. The default production image includes the license and excludes test fixtures; the Linux acceptance target includes test source and production conversion tools.

On 2026-12-06, `tests/ingestion-conversion.test.ts` passed **11/11** in Linux Docker amd64 (Node 26/bookworm, non-root UID 1000, isolated PostgreSQL 16) with real workers. It exercised all supported format families, actual chapter text and order, TOC/internal links, a FB2 note and image, standalone EPUB conformance, retained originals, authorized read-only derivatives, optional/required failure outcomes, cancellation, timeout, killed-owner recovery, fencing and independent heavy admission. The MOBI and KF8 fixtures are public-domain *Alice's Adventures in Wonderland* files from [Project Gutenberg ebook 11](https://www.gutenberg.org/ebooks/11); the AZW case uses MOBI content with an AZW extension to test underlying-format detection. The FB2 fixture is generated locally. `tests/processing-policy-api.test.ts` passed **9/9** in the same Linux target, including registry discovery, incompatible-pair rejection, selected-converter preview and inherited resource limits. The upload regression suite passed **2/2** with workers; the corrected missing-owner fixture checks explicit intake authorization.

The Edge browser smoke check passed against an isolated API and Vite frontend at 1440×900 and 390×844 in dark/light themes. It exercised administration routes, resource edit/cancel/save/restore, and a focused MOBI Stage 06 check showing only the compatible Foliate converter and the EPUB validator. The isolated API needed a separate non-internal Docker network to publish its host port; the conversion acceptance network remained internal. Representative fixtures demonstrate these paths, not every legacy variant. Font and complex illustrated Kindle sources have not received equivalent content-level acceptance. Linux arm64 and a full repository suite were not run for this work.
