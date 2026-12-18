# CI stabilization acceptance report

**Status: OPEN — hosted PR validation and post-merge nightly publication are not demonstrated.** Local static checks are not a substitute for the requested hosted acceptance.

## Hosted acceptance record

| Evidence | Result |
| --- | --- |
| Stabilization PR and required-check URL | Pending GitHub access |
| Full required CI matrix | Pending hosted run |
| SQL lint | Pending hosted run |
| Populated snapshot-to-head migration upgrade | Pending hosted run |
| Shelf integration suite | Pending hosted run |
| Ingestion media/storage suite and duration | Pending hosted run |
| Post-merge nightly run on combined `develop` commit | Pending hosted run |
| Candidate OCI digest, `nightly` tag and SHA tag | Pending hosted run |
| AMD64 and ARM64 readiness on ports 3000 and 3001 | Pending hosted run |
| Published SBOMs and provenance retrieved from the published digest | Pending hosted run |
| Deprecated Node 20 action warnings | Pending hosted run |
| Failure artifacts and diagnostics | Pending hosted run |

No hosted result, test count, duration, or digest is inferred from local checks.

## Historical timeout disposition

Nightly #23 ([run 50103589475](https://github.com/feylore-media/feylore/actions/runs/50103589475)) ran at `2e9616f`, before the combined PR #74/#75 state, and was reported to time out in ingestion media/storage. Its historical cause is **unknown**. The available evidence does not distinguish a hang, database contention, resource leakage, network dependency, or workload duration. Keep that historical event separate from any current failure.

The corrected job has a bounded 45-minute test process inside a 50-minute job. It records verbose Vitest output and periodic PostgreSQL activity/lock and process snapshots; it uploads those logs alongside hidden JSON/JUnit reports when present. If the process reaches the internal timeout, available artifacts should be used to identify the slow test, wait state, or active process. If the suite passes, record its observed duration and artifact evidence without assigning a historical cause.

## Safeguards to confirm in hosted runs

- CI reusable selection runs all required non-Docker checks for nightly; nightly image work proceeds independently.
- Both platform variants run successfully and pass health checks on ports 3000 and 3001.
- Vulnerability findings remain informational. Vulnerability scanner execution errors, secret findings, and secret scanner errors fail the candidate job and prevent publication.
- The one-day OCI workflow artifact is not a public staging image. The publish job waits for successful CI and candidate checks, uses Skopeo digest-preserving copy, verifies both tags against the built manifest digest, and retrieves platform SBOMs and SLSA provenance from that digest.
- Nightly workflow concurrency serializes runs; the publish job checks that its selected SHA is still the `develop` head to reject stale candidates.
- GitHub Actions use Node 24-capable releases to eliminate Node 20 deprecation warnings.

## Local evidence (2026-12-17)

| Check | Result |
| --- | --- |
| Frontend TypeScript | Passed |
| Server TypeScript | Passed |
| ESLint on affected TypeScript files | Passed |
| Prettier on changed files | Passed |
| Workflow reference/invariant verifier | Passed |
| Workflow YAML parse | Passed |
| Migration journal validation | 106 entries passed |
| `git diff --check` | Passed |
| Vitest migration integration | Not run to completion: local Vite config loading failed with `spawn EPERM` |
| `pnpm lint:sql` | Blocked before checks by pnpm store-lock access denied; direct SQL lint also lacks local `pglast` |
| Drizzle CLI check | Blocked locally with `spawn EPERM` |

These results do not close hosted acceptance. GitHub access was unavailable during submission preparation: the configured `gh` account token is invalid and the GitHub API connection fails through the configured local proxy. Consequently, branch protection could not be queried, and a push, PR, hosted CI run, merge, or nightly dispatch has not been performed.

## Completion record

After GitHub access is restored and the change passes the normal protected PR workflow, update this report with the PR/check/run URLs, commit SHAs, test counts, durations, timeout-diagnostic findings, candidate and published digests, both tag-resolution checks, and SBOM/provenance inspection output. Leave open any failed or unverified criterion; do not weaken validation to close it.
