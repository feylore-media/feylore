# CI stabilization acceptance report

**Status: Hosted acceptance complete.** The full PR matrix passed, the change was merged through the normal PR path, and nightly published the validated multi-platform image from the resulting `develop` commit. Nightly #23's historical timeout cause remains unknown and is documented separately below.

## Hosted acceptance record

| Evidence | Result |
| --- | --- |
| Stabilization PR | [PR #76](https://github.com/feylore-media/feylore/pull/76), merged as `e717ee060940065987672749f96335accce220a3` |
| Final diagnostics/reporting follow-up | [PR #77](https://github.com/feylore-media/feylore/pull/77), merged as `c7870243dded91ca42c95b5fa180d0deb2f545d3` |
| Full final PR matrix | [CI run 50223088892](https://github.com/feylore-media/feylore/actions/runs/50223088892) — all 12 routine checks, aggregate, CodeQL and applicable checks passed |
| SQL lint | Passed in PR #77 and final nightly |
| Populated snapshot-to-head migration upgrade | Passed in PR #77 and final nightly migration jobs |
| Shelf/media integration | Passed in PR #77 (3m27s) and final nightly (3m34s) |
| PR #77 ingestion media/storage | 16/16 suites, 279/279 tests; job 28m12s |
| Final post-merge nightly | [Nightly run 50226832618](https://github.com/feylore-media/feylore/actions/runs/50226832618), succeeded on merged `develop` commit `c7870243dded91ca42c95b5fa180d0deb2f545d3` |
| Nightly reusable validation | All 11 applicable non-Docker checks passed, including `CI required`; reusable Docker was skipped because the independent candidate job validates the image |
| Nightly ingestion media/storage | 16/16 suites, 279/279 tests, no failures/skips; Vitest 1577.38s (26m17s), job 26m49s |
| Multi-platform image candidate | `sha256:60b6fcbd068332fd79b844b48b7a5b3b3b850ce8a9e03d46119a907e5e891a14` |
| AMD64 and ARM64 validation | Both image architectures passed Argon2 native-module execution and readiness checks on ports 3000 and 3001 |
| Vulnerability scan | Informational scans passed. AMD64 OS: 18 Critical / 541 High; ARM64 OS: 18 Critical / 540 High. Each architecture's application-library scan reported 26 High and 0 Critical. Findings do not block nightly publication. |
| Secret scan | Both architectures passed with zero detected secret findings. Scanner failures remain blocking. |
| Publication and digest preservation | Publisher confirmed `develop` still matched the selected SHA, copied the same OCI candidate with Skopeo `--preserve-digests`, and succeeded only after comparing both `nightly` and `sha-c7870243dded91ca42c95b5fa180d0deb2f545d3` manifest digests to the candidate digest above |
| SBOM and provenance | Publisher retrieved and validated non-empty SPDX SBOMs for AMD64 and ARM64 and SLSA provenance from the published candidate digest |
| Candidate staging and cleanup | Candidate was an unpublished OCI workflow artifact (658,932,244 bytes, one-day retention); no public staging tag was created. The artifact expires automatically. |
| Concurrency / stale-run protection | Nightly concurrency serializes publication without cancelling an active run; publisher rechecked the `develop` head before writing tags |
| GitHub Actions runtime | No deprecated Node 20 runtime warning occurred. `actions/download-artifact@v7` still emits a Node `Buffer()` deprecation warning; that is distinct from the removed Node 20 warning. |
| Test reports and diagnostics | Final nightly artifact `integration-ingestion-media-results` contains passing Vitest JSON and JUnit, verbose logs, and PostgreSQL/process diagnostics. The failed PR attempt [run 50209000932](https://github.com/feylore-media/feylore/actions/runs/50209000932) also retained reports and diagnostics. Artifacts upload on failed or internally timed-out runs. |

The nightly candidate build starts independently of reusable CI. Publication gates on both candidate validation and the complete required non-Docker validation matrix, so a validation failure does not publish. CI's test-only rate-limit override is isolated from production limits. No committed migrations were edited.

## Ingestion duration and timeout evidence

The final nightly's ingestion job took 26m49s end to end. Vitest reported 279/279 tests across 16/16 suites in 1577.38 seconds (26m17s). PR #77's corresponding job took 28m12s. Earlier corrected runs varied from 27m50s to 31m31s of Vitest time, showing that a 30-minute job limit was too fragile for this workload.

The final nightly diagnostic artifact contains 106 snapshots across the job, including `pg_stat_activity` rows from 13 isolated test databases. The snapshots recorded active test/database processes and no non-empty `pg_blocking_pids` results. Test output and JSON/JUnit reports confirm the suites continued and completed. This current run did not reproduce a hang or sustained lock contention; it completed the large workload within the 45-minute diagnostic bound. This evidence does not establish why Nightly #23 stopped.

Historical [Nightly #23 run 50103589475](https://github.com/feylore-media/feylore/actions/runs/50103589475) ran on `2e9616f`, before the combined PR #74/#75 state. Its root cause remains **unknown**. There is no evidence from that run to distinguish a hang, contention, resource leakage, network dependency, or excessive duration. Do not assign it the current suite's observed duration as a definitive cause.

## Failure behavior and remaining limitations

- SQL lint, migrations, shelf integration, the full ingestion suite, image checks, and the aggregate all passed on PR #77 / final nightly.
- Vulnerability findings are informational by user decision, including known Critical findings. Secret findings and scanner execution errors block publication.
- The workflow validates both published architectures before copying the exact candidate digest; it does not rebuild during publish. Both tags are checked against that digest, and SBOM/provenance retrieval is part of the publish step.
- The historical Nightly #23 failure remains unexplained; the successful present-day runs cannot establish its cause.
- `actions/download-artifact@v7` continues to print a Node `Buffer()` deprecation warning; no action reported the deprecated Node 20 runtime warning.

The stabilization acceptance criteria are complete based on hosted evidence, not local static checks. Retain the Nightly #23 cause as a separate unresolved historical question unless new evidence becomes available.
