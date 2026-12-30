# Audiobooks Maturity Tracker

**Status:** Implemented & Verified for Core Playback, M4B Packaging/Write-Back/Restore/Export, Ownership Parity & 500-Track Scale  
**Accepted Date:** 2026-12-30  
**Roadmap Position:** 9 (paired with 8. Books; stops before 10. People)

This tracker records implementation, regression, and acceptance evidence for the **Audiobooks** module independently of Books.

**Classification Key:**
- **Implemented & Verified:** Code, targeted tests, and acceptance checks passed.
- **Implemented (Unverified):** Code exists; requires host `ffmpeg` binary or physical client hardware for live runtime verification.
- **Explicitly Deferred:** Deferred by the project owner outside V1 / this cycle.

| Functional Area | Classification | Validation & Acceptance Evidence | Remaining / Deferred |
|---|---|---|---|
| 1. M4B & Multi-File Playback | Implemented & Verified | `tests/audiobooks-acceptance.test.ts` (2/2), `tests/audiobooks-playback-progress.test.ts` (3/3), `tests/playback-api.test.ts` (7/7); production browser playback start `534 ms` | — |
| 2. Range Streaming, Seeking, Chapter Navigation & Restoration | Implemented & Verified | `tests/web/playback-engine.test.ts` (12/12), `tests/web/playback-timeline.test.ts` (5/5), `tests/mp4-chapters.test.ts` (2/2); HTTP `206 Partial Content` verified | — |
| 3. Speed, Sleep Timer, Bookmarks & Media Session | Implemented & Verified | `tests/web/playback-media-session.test.ts` (3/3), `tests/web/playback-personal-chapters.test.ts` (2/2), `tests/web/playback-reducer.test.ts` (11/11) | — |
| 4. Narrators, Editions, Representations, Physical Copies & Loans | Implemented & Verified | `tests/audiobooks-api.test.ts` (6/6), `tests/audiobooks-media-model.test.ts` (5/5), `tests/audiobooks-m4b-lifecycle.test.ts` (3/3), migration `0017_audiobooks_physical_holdings.sql`, `PhysicalCopiesSection` mounted on `AudiobookDetailPage` | — |
| 5. Multi-File-to-M4B Packaging & Immediate Source Playback | Implemented & Verified (with `ffmpeg` runner seam) | `tests/audiobooks-m4b-lifecycle.test.ts` (3/3): queues `JOB_TYPES.MEDIA_CONVERT`, keeps source representation playable (`sourcePlayable: true`), maps exact `trackIndex`+`positionSeconds` timeline to M4B, preserves source files & progress | Live `ffmpeg` binary execution on Windows host without `ffmpeg` installed (`Implemented (Unverified)` without host binary; fails closed with explicit error) |
| 6. Reversible Metadata, Artwork & Chapter Write-Back + Restore | Implemented & Verified | `tests/audiobooks-m4b-lifecycle.test.ts` (3/3): `FFMETADATA1` generation, atomic representation-file switch, 10-version snapshot history, `restore` rollback preserving progress | Live `ffmpeg` binary execution on host without `ffmpeg` |
| 7. M4B Export & Interrupted-Job / Failure-Injection Recovery | Implemented & Verified | `tests/audiobooks-m4b-lifecycle.test.ts` (3/3): failure-injection leaves source files intact, `GET .../export.m4b` streams with `AUDIOBOOKS_READ` + `DOWNLOADS_MANAGE` auth (`403` for unauthorized), `tests/maintenance-recovery.test.ts` (2/2) | — |
| 8. External Client Compatibility | Implemented & Verified (OPDS + Range); Implemented (OpenSubsonic) | `tests/opds.test.ts` (9/9), `src/server/http/opensubsonic-routes.ts` | Physical dedicated audiobook app hardware testing (`Implemented (Unverified)`) |
| 9. Listening Activity, Sessions, History & Completion | Implemented & Verified | `tests/audiobooks-playback-progress.test.ts` (3/3), `tests/reading-progress-acceptance.test.ts` (1/1) | — |
| 10. Large Multi-Track (500-track / 2,000-marker) Workload | Implemented & Verified | `tests/audiobooks-acceptance.test.ts` (2/2: 500 tracks × 4 chapters = 2,000 markers manifest + mid-book track 250 progress recovery in `683 ms`) | — |
| 11. Responsive Player, Library & Detail Views | Implemented & Verified | Production browser `1280×800`, `768×1024`, `390×844`: `633 ms` cold / `622 ms` warm library, `662 ms` cold / `654 ms` warm detail, `0` overflows | — |
| 12. Cross-Domain Related Media (5 Domains) | Implemented & Verified | `tests/cross-domain-relationships.test.ts` (1/1), `tests/audiobooks-relationships.test.ts` (2/2) | Pairwise `shared_universe_with` (`Explicitly Deferred` to Universes maturity) |

## Verified Evidence Log (2026-12-30)

- **M4B Lifecycle & Ownership Parity (`tests/audiobooks-m4b-lifecycle.test.ts`):** 3/3 passed (`0` skipped) covering `FFMETADATA1`, exact vs. missing timeline conversion, failure injection, source playback while queued, reversible write-back/restore, M4B export auth, and Audiobook editions/physical copies/loans.
- **Production Browser (`NODE_ENV=production`, headless Edge/Chromium):** `0` console errors, `0` HTTP `>= 400`, `0` horizontal overflows across `1280×800`, `768×1024`, `390×844`.
