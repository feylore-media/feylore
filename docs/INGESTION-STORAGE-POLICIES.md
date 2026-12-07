# Ingestion organization, storage and retention

Functional milestone following `f9ba719`, December 6, 2026. This records ING-16, ING-17, ING-19 and ING-21 implementation and representative acceptance. Distribution and consolidated release acceptance remain separate.

## Configuration and administration

`ModuleProcessingPolicy.storage` is the authoritative optional storage policy. Module defaults, matching file-type/mount profiles and authorized explicit overrides use the existing processing policy service. Intake snapshots freeze the chosen policy and profile version. Current permissions, mount capabilities, source identity and registration checks remain mandatory during execution.

The library's configured mount is the default destination. An explicit destination must be that mount or an existing `library_storage_locations` assignment. External derivative destinations use the library's existing explicit derivative assignment. No mount is inferred from an arbitrary client filesystem path.

Stage 08 retains the shared title/path templates and exposes a destination preview. Import policies reuse the same preview and storage fields. Previews validate module/file eligibility, assignments and source constraints, use sample metadata for provisional values and report filesystem/reservation collisions. The worker reserves the actual destination after extraction. A conflicting name receives the durable intake identifier and never authorizes overwriting unrelated content. Disabling organization produces a flat destination with the original filename. Reference mode preserves the full existing source path independently of naming settings.

Stage 09 and Import policies expose the same operations, original retention and draft presets. Presets populate the existing policy rather than create another settings system. The managed preset copies and preserves originals, the external preset references files in place, and the period preset preserves originals for 30 days. Destination selectors remain subject to library assignment and execution-time authority. Storage administration exposes write, move, delete and source-hardlink capabilities. Hardlinks default off on existing and new mounts.

The new policy takes precedence over the legacy retention fields. Existing `sourceRetirement` and `originalRetention` configurations remain readable. The legacy retirement field retains its books-only API restriction; the explicit storage policy supports other eligible modules. An explicit legacy archive destination intent must resolve uniquely to an authorized managed mount.

## Supported operations

| Operation | Behavior and requirements |
| --- | --- |
| Copy | Existing reserved temporary copy, integrity verification, exclusive finalization and canonical registration. Originals remain by default. |
| Move | The same copy/publication protocol followed by independent source retirement. Requires a managed source with write, move and delete authority. |
| Reference | Watched filesystem source in the library destination mount. No renaming or relocation. External/read-only and hash-disabled policies remain supported. |
| Hardlink | Explicit opt-in on both source and destination, a writable managed destination and a source that is not read-only. The filesystem must support links between the paths. No silent copy fallback for a requested source hardlink. |

Application writes through the storage adapter detach multiply linked content before replacement. Metadata writeback retains its existing replacement workflow. Hardlinked content still shares bytes with external writers, so copy remains the conservative default. Physical volume boundaries and mount implementations can make linking unavailable even when paths are configured separately.

Managed transfer integrity hashing remains mandatory. Hash-disabled inputs support reference ingestion and existing authorized conversion derivatives, rather than an unverified managed copy. Read-only sources cannot be retired. The existing TTRPG source-retirement restriction remains in force. Source retirement rechecks live permissions, source references, inode/observation evidence, checksum, verified destination and durable canonical registration. Published representations remain independent of intake-original retirement.

## Independent retention

| Original policy | Behavior |
| --- | --- |
| Preserve | Default. Original remains in place. |
| Archive | Bounded streaming TAR/GZIP into an authorized managed archive mount, defaulting to the publication destination. Archive evidence records size and checksum, and the bytes fed into TAR must match the verified source checksum. Source remains preserved. |
| Retire | Retirement only after verified publication and required child publication. |
| Period | Persist a stable publication-based deadline and queue the existing `ingest.cleanup` task with `eligible_at`. Revalidate everything at the due time. |

Archive input/output are bounded by the configured ingestion archive byte limit, with cancellation and a five-minute deadline. Exclusive generated archive paths and prepared artifact records precede archive creation. Completed archives are verified before reuse. Unconfirmed archive attempts after interruption are retained for recovery review; their automatic reclamation needs additional identity evidence and acceptance. This conservative limitation cannot delete an original or a published representation.

Source retention does not retire registered source Files shared with another representation. Conversion/alignment outputs and reusable evidence retain their existing independent lifecycle. Children explicitly preserve their source evidence rather than inherit an original's retirement or archive policy. Temporary transfer cleanup continues through the existing fenced recovery protocol. General cron/scheduling administration is outside this milestone.

## External libraries and reprocessing

Existing bounded external maintenance records missing/changed observations, distinguishes mount outages, reassociates same-device inode-preserving renames without hashes and preserves Work/File/Representation identities, user metadata and reading history. It does not delete canonical records when a source disappears. EPUB extraction and conversion need an explicitly assigned managed derivative destination. Unknown cross-device replacement remains a review case.

`POST /api/v1/ingest/items/:id/reprocess` requires the owned published intake plus current import/retry authority. Explicit policy changes additionally require system settings write permission. The queued request records the selected current policy. Generic task enqueue cannot submit internal reprocessing tasks.

Metadata refresh uses the existing enrichment service and protected-field synchronization. Conversion uses the existing independent conversion resource, source verification and derivative publisher. Enhancement delegates to the existing alignment task and its independent resource. Organization/storage operations reuse verified parent checkpoints and canonical references, then run organization, transfer and publication for an artifact-backed managed representation. Current canonical titles and user overrides supply naming values. A stable source/policy/metadata artifact key prevents repeated organization requests from publishing another identical derivative. The prior published representation remains accessible. Reference requests record an intentional skip. Unsupported/disabled conversion remains an explicit skip according to its existing policy.

The completed-intake activity screen exposes metadata, conversion, organization and storage reprocessing. Enhancement retains its companion-selection workflow/API. Organization/storage reprocessing adds an independently published representation; destructive relocation of registered source representations is outside this implementation. The existing derived nesting limit still applies. Arbitrary dependency graphs and alias-only renormalization remain backlog work.

## Validation and remaining acceptance

`tests/ingestion-storage-policies.test.ts` exercises real pg-boss execution with isolated PostgreSQL and generated fixtures. Its ten cases cover assigned destinations and collision preservation, provisional previews, non-EPUB retirement, archive contents/evidence, early/due period retention, hardlink opt-in and detachment, targeted organization/current canonical naming, targeted EPUB conversion, external rename/missing/history preservation the three shared presets through named profiles and blocked write/move/delete capabilities through the administration API. The final focused external case additionally checks intentional reference/disabled-conversion skips and an explicitly authorized managed conversion derivative from a hash-disabled external source. Related policy API and intake-snapshot tests cover existing inheritance and authorization contracts.

The focused browser script is `tests/storage-browser-smoke.mjs`, using the existing isolated administration fixture and Edge CDP. It checks Stage 08/09 and Storage at 1440×900 dark and 390×844 light, preset/retention transitions, save/readback, destination previews, capability controls and horizontal overflow. It restores the original policy. Full theme/device combinations, screen readers and every administration state remain consolidated acceptance work.

Migration `0084_storage_operations.sql` preserves existing storage/hash configuration and initializes hardlinks off. Fresh database migration and an isolated prior-schema row upgrade were exercised. The pre-existing generated migration snapshot predates several hand-written migrations; full schema snapshot reconciliation remains a development tooling limitation and must precede future generated schema changes.

Remaining release validation includes actual cross-device moves, SMB/NFS and unusual inode/link semantics, Windows filesystem acceptance for the new paths, disk/power-loss recovery of archive and delayed-retention work, cleanup of unconfirmed archive creations, exhaustive format/module combinations, repeated/deep reprocessing chains, capacity/performance testing and complete browser/accessibility acceptance. Configurable removal of unavailable external records and alias-only renormalization remain unimplemented. No production release readiness is claimed.

Observed validation commands and results

- `node node_modules/vitest/vitest.mjs run --config vitest.integration.config.ts tests/ingestion-storage-policies.test.ts tests/ingestion-profile-snapshot.test.ts tests/processing-policy-api.test.ts` in the existing Linux validation image with current source/tests/migrations mounted and disposable PostgreSQL. Storage workflows passed 9/9 and profile snapshot passed 1/1. The initial related policy run had one failure exposing an expanded legacy retirement guard; restoring the guard produced 9/9 on the focused policy rerun.
- `... tests/ingestion-storage-policies.test.ts -t 'reprocesses organization'` on a fresh disposable database passed the final current-title, anonymous rejection and repeat-request idempotence case. Eight unrelated cases were intentionally excluded by this focused filter.
- The final focused archive case passed 1/1 after adding streamed input checksum verification, with nine unrelated cases excluded.
- The final focused mount-capability case passed 1/1 with nine unrelated cases excluded.
- The final focused external-reference reprocessing case passed 1/1 on its own fresh database, with eight unrelated cases excluded.
- `node tests/storage-browser-smoke.mjs` passed six page/viewport checks with isolated administrator fixture credentials and restored its original policy. Initial harness attempts required matching the preview application origin, selecting labels without option text and waiting for inventory loading; the final harness passes.
- `node node_modules/typescript/bin/tsc -p tsconfig.json --noEmit` and `... -p tsconfig.server.json --noEmit`, ESLint over changed TypeScript/JavaScript, Prettier over changed supported files, `node scripts/check-migrations.mjs` (85 entries), and `git diff --check` passed.
- `node node_modules/vite/bin/vite.js build` passed after granting its ordinary child-process access. Existing chunk-size warnings remain. No application Docker image or distribution build was performed; the existing validation image supplied Linux dependencies.
- PostgreSQL fresh migration and prior-schema storage-row upgrade passed. The upgrade preserved `hash_enabled=false` and initialized all existing operation defaults with `hardlink=false`.

Earlier incomplete fixture runs left queued work pointing at removed temporary roots in the disposable database. Follow-up diagnostics identified those fixture leftovers; the final changed reprocessing acceptance used a fresh database. No production database or user media was used. Full suites, distribution checks and uncommon filesystem matrices were not run.
