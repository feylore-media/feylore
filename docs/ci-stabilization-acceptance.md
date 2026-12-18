# CI stabilization acceptance report

**Status: OPEN — follow-up workflow fixes and acceptance on the final `develop` commit are pending.** The first PR and nightly acceptance runs passed, but their summaries exposed shell quoting errors, and the ingestion diagnostics queried only the default database while tests use isolated databases. Those issues are being corrected before closing this work.

## Hosted acceptance record

| Evidence | Result |
| --- | --- |
| Stabilization PR | [PR #76](https://github.com/feylore-media/feylore/pull/76), merged by merge commit `e717ee060940065987672749f96335accce220a3` |
| PR full CI matrix and aggregate | [CI run 50213265430](https://github.com/feylore-media/feylore/actions/runs/50213265430) — all 12 routine checks, the `CI required` aggregate, CodeQL and CodeRabbit passed |
| SQL lint | Passed in PR and nightly runs |
| Populated snapshot-to-head migration upgrade | Passed in PR and nightly database migration jobs |
| Shelf/media integration | Passed in the media integration job in 3m24s |
| PR ingestion media/storage | 16/16 suites, 279/279 tests; Vitest 31m31s, job 32m14s |
| Post-merge nightly on combined `develop` commit | [Nightly run 50217851681](https://github.com/feylore-media/feylore/actions/runs/50217851681) — succeeded on `e717ee060940065987672749f96335accce220a3` |
| Nightly reusable validation | All 11 applicable non-Docker checks passed; reusable Docker job was skipped. `CI required` passed. |
| Nightly ingestion media/storage | 16/16 suites, 279/279 tests; Vitest 27m50s, job 28m38s |
| Candidate image | `sha256:afe9a81172e6d9f8fb844f6086812e2f6c50547871ae1218bc4d597820ac2e56` |
| AMD64 and ARM64 image readiness | Passed on both architectures; readiness endpoints on ports 3000 and 3001 succeeded |
| Vulnerability scan | Informational scans passed. AMD64 reported 18 Critical / 541 High OS package findings; ARM64 reported 18 Critical / 540 High. Each architecture also reported 44 application-library findings (26 High, 0 Critical). |
| Secret scan | Passed on AMD64 and ARM64 |
| Publication and tag digests | Publish job passed Skopeo `--preserve-digests` copies and verified both `nightly` and `sha-e717ee060940065987672749f96335accce220a3` resolve to the candidate manifest digest above |
| SBOM and provenance | Publish job retrieved and validated each platform SBOM and SLSA provenance from the published digest |
| Nightly candidate staging | Unpublished OCI workflow artifact, 658,932,290 bytes, one-day retention; no registry staging tag |
| Deprecated Node 20 warnings | No Node 20 runtime warning appeared in either hosted acceptance run. Other deprecation notices remain: one `pg` client-query warning in integration output and a Node `Buffer()` warning in `actions/download-artifact@v7`. |
| Failed-run reports and diagnostics | Failed PR attempt [run 50209000932](https://github.com/feylore-media/feylore/actions/runs/50209000932) retained JSON, JUnit, verbose logs and diagnostic snapshots. The failure was one reporting-classification assertion (278/279), not a test timeout. |

The image build, security scans, and validation jobs ran independently. Publication began only after the full non-Docker matrix and candidate job succeeded. The publisher confirmed that `develop` still pointed at the selected SHA before copying, and the run-level concurrency group serialized nightly runs.

## Ingestion duration and timeout evidence

The first full PR attempt on `024f947` ran the entire ingestion suite for 28m45s and completed with one failing assertion in `tests/ingestion-reporting.test.ts`. That test exposed an inconsistent generic failure projection; it was fixed in `04fc099`. The corrected PR run completed all 279 tests in 31m31s, and the post-merge nightly completed all 279 in 27m50s. These measurements show substantial run-to-run duration variation and explain why a 30-minute ceiling was fragile for the current workload.

The successful PR diagnostic artifact contains 127 snapshots over 31m38s. Process samples repeatedly showed active Node workers and PostgreSQL backends. Lock samples included one ungranted `ExclusiveLock` at a single snapshot, with no evidence of sustained lock contention. Current evidence supports a long CPU/database workload rather than a hang; it does not establish that the historical Nightly #23 failure had the same cause. No historical artifact establishes resource leakage or an external network dependency.

The historical [Nightly #23 run 50103589475](https://github.com/feylore-media/feylore/actions/runs/50103589475) ran at `2e9616f`, before the combined PR #74/#75 state. Its exact cause remains **unknown** and is recorded separately from current reproducible results.

The follow-up adjusts the sampler to include activity across all isolated test databases; the first hosted implementation filtered `pg_stat_activity` to the default connection database and therefore did not show per-file test database sessions. The current job keeps a 45-minute command bound inside a 50-minute job, emits verbose output and uploads JSON/JUnit and diagnostic logs on failure. A successful run does not prove how the historical run ended.

## Safeguards verified and pending

- **Verified in the hosted nightly:** vulnerability findings are informational; both secret scans passed; both architectures became ready on ports 3000 and 3001; candidate digest was preserved and checked against both tags; published SBOMs and provenance were discoverable from the digest; candidate artifact expires after one day.
- **Verified by workflow configuration and this nightly:** image validation runs independently of CI; Docker is excluded from reusable nightly validation; publish gates on both jobs; stale selected commits are rejected; nightly concurrency serializes runs.
- **Pending final hosted run:** corrected summary output (the first run emitted harmless `command not found` diagnostics because shell interpreted Markdown backticks as command substitutions) and the all-database diagnostic sampler. Re-run the full PR matrix, merge through the PR workflow, and run Nightly on that final combined `develop` commit before closing acceptance.
- **Branch configuration:** repository rulesets protect `main`; the branch protection endpoint returned 404 for `develop`. PR #76 was merged through the normal PR command only after all PR checks passed; no protection or check was bypassed.

## Local checks

Local type checks, lint/format checks on affected files, workflow validation, migration journal validation and `git diff --check` passed where available. Local SQL tooling and some pnpm/Vitest invocations were blocked by Windows package-store/`spawn EPERM` limitations; hosted CI is the acceptance source for SQL lint and integration tests.

## Completion record

Keep this report open until the follow-up PR passes its full hosted matrix, is merged normally, and a nightly publication succeeds on the resulting `develop` commit. Append the final PR/run links, SHA, durations, digest, tag verification, SBOM/provenance checks and updated diagnostic observations. Keep Nightly #23's historical cause labeled unknown.
