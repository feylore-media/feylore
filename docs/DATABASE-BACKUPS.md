# Database backups and operator restore

Feylore backs up PostgreSQL-backed application state. Enable backups explicitly in Tasks & jobs > Maintenance policies, selecting an application-managed writable/deletable storage location. Use a location protected from untrusted writers. Budget free space for the configured maximum archive plus the minimum reserve; retain at least one verified backup. Daily scheduling is a separate checkbox. Existing schedules remain editable.

## Native tooling and packaging

The unified application Dockerfile copies PostgreSQL 16 `pg_dump`, `pg_restore` and libpq from the Bookworm PostgreSQL stage into the Bookworm Node runtime; runtime libraries include libpq, lz4 and zstd. Paths are architecture-neutral for the existing AMD64/ARM64 builds. Build-time version checks fail if tools are absent. There is no backup sidecar or Docker socket. Native/Linux availability is reported in task eligibility. Local development on Windows cannot run the backup tasks.

This adds native PostgreSQL client binaries/libraries to the application image and its distribution/security inventory. Linux amd64 acceptance uses PostgreSQL 16 Bookworm binaries in the existing runtime. No new image or multi-architecture build was run for this feature; normal distribution CI owns those checks.

[PostgreSQL pg_dump](https://www.postgresql.org/docs/16/app-pgdump.html) provides a consistent snapshot while ordinary application reads/writes continue. Feylore uses custom-format archives, omits ownership/ACL restoration requirements and coordinates migrations through the existing migration advisory lock. Backups use its shared form; migrations take the exclusive form. Existing resource admission bounds backup concurrency without stopping reading/playback.

## Artifact protocol and verification

Internal archives live under `.feylore-backups/<opaque backup ID>/`. The application records a writing intent before creating a private directory and exclusive `database.partial`, persists identity, runs a bounded native processor, fsyncs output, computes SHA256 and writes/fsyncs an independent manifest. Database intent precedes renaming to `database.dump` and `manifest.json`; directories are synced before the receipt becomes created.

The manifest records backup/run identity, size and checksum. It survives a database restore whose snapshot predates its own finalization receipt. Recovery accepts the complete archive only when original ownership/identity, manifest and checksum agree. Ambiguous artifacts remain for review. No raw database connection URL enters command arguments, public reports or native stderr logs.

Creation is **not verification**. The independent verification task checks recorded identity, size, manifest, checksum and reads all archive contents with `pg_restore --file=/dev/null`; it records its own run and verified timestamp. This is archive validation, not an automatic restore test. Perform regular disposable restore rehearsals.

Retention retires only older verified archives beyond the configured count after checking the retained archive. New failed attempts never count as replacement backups. Owned abandoned partials older than an hour may be cleaned after the run settles; complete finalized artifacts are recovered instead. Unknown contents, changed identity, corrupt keepers and uncertain ownership stop deletion and produce findings.

## Restore into a disposable PostgreSQL 16 database

1. Identify a verified backup in execution history. Copy `database.dump` and `manifest.json` together to a protected operator workspace. Check `sha256sum database.dump` and file size against the manifest; keep the original backup intact.
2. Use a separate PostgreSQL 16 instance/database and credentials. Supply connection details through protected PostgreSQL environment/service/password files. Never place passwords in command arguments or shell history. Confirm the target is disposable and empty.
3. Create the target database with `createdb <disposable_database>` and restore using `pg_restore --exit-on-error --no-owner --no-acl --dbname=<disposable_database> database.dump`. Inspect the command exit status. [pg_restore options](https://www.postgresql.org/docs/16/app-pgrestore.html) describe ownership and archive handling.
4. Validate known library metadata, users, permissions and application state. Start a compatible application against this isolated database with private test storage. Do not let restored queues/watchers access production media or send notifications. Resolve storage configuration before permitting workers to run.
5. Close test application connections and dispose of only the named test database when the rehearsal is complete. Keep the original verified archive and record the rehearsal result outside that disposable database.

The maintenance integration test performs native dump/verification, restores into a uniquely named disposable database, checks a real book marker and users, closes connections and drops only that test database. It also verifies that failed new backups preserve the previous bytes.

Production disaster recovery is an explicit operator operation: stop API/worker writers, preserve the failed database and diagnostics, rehearse restoration, then switch deployment configuration deliberately. Feylore provides no endpoint to overwrite its running database. Review restored job intents and schedules before re-enabling workers; retain archive manifests, because the restored snapshot can precede finalization.

## What else the operator must protect

Back up deployment/Compose configuration, environment settings, encryption/session/provider secrets and credentials separately with appropriate access controls. Original managed media, external/read-only collections, generated media/artwork, uploaded font files under managed storage (`fonts/`), dataset files and other filesystem resources are not contained in the database archive. Font registry rows restore from the database dump; served faces still require the corresponding managed storage bytes (and built-in assets from the application image under `assets/fonts/`). Their paths and references in restored application state do not recreate their bytes. Database dumps also contain private user data and stored credentials; restrict archive access and protect any off-host copy. This milestone adds no media mirroring, cloud integration or automatic off-host transfer.

Structured process logs are stdout; configure deployment logging-driver rotation/retention. Preserve unresolved incident logs and backup manifests according to operator policy. Database history retention preserves unresolved application diagnostics and does not rotate host logs.
