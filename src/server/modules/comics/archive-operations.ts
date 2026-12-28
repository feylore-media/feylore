import { randomUUID, createHash } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { and, eq, desc, isNull, sql } from "drizzle-orm";
import { z } from "zod";
import type { AppContext } from "../../context.js";
import * as s from "../../db/schema.js";
import { PERMISSIONS as P } from "../../../shared/permissions.js";
import {
  comicArchiveAction,
  type ComicArchiveAction,
} from "../../../shared/comics.js";
import {
  ForbiddenError,
  NotFoundError,
  ValidationError,
  ConflictError,
} from "../../../shared/errors.js";
import { hashFileOnce } from "../intake/storage-placement.js";
import { archiveContents, portableXml, buildCbz } from "./archive-output.js";
import { verifyArchiveEntries } from "../media-extraction/archive.js";
import { JOB_TYPES } from "../jobs/types.js";

const details = s.comicRepresentationDetails;
const digest = (value: unknown) =>
  createHash("sha256").update(JSON.stringify(value)).digest("hex");
export const comicArchiveParams = z.object({
  comicId: z.string().regex(/^[a-z0-9]{6}$/),
  representationId: z.string().uuid(),
});
const operation = comicArchiveParams.extend({
  archiveAction: comicArchiveAction,
  preview: z.string().regex(/^[0-9a-f]{64}$/),
});
type Operation = z.infer<typeof operation>;
async function sourceFor(
  ctx: AppContext,
  userId: string,
  comicId: string,
  rep: string,
) {
  const perms = await ctx.authz.loadUserPermissions(userId);
  const user = await ctx.db.query.users.findFirst({
    where: eq(s.users.id, userId),
    columns: { disabledAt: true },
  });
  if (
    !user ||
    user.disabledAt ||
    !perms.has(P.COMICS_READ) ||
    !perms.has(P.FILES_STREAM) ||
    !(await ctx.systemSettings.getEnabledModules()).includes("comics")
  )
    throw new ForbiddenError();
  const ids = await ctx.comics.listDownloadFilesForUser(userId, comicId, rep);
  const [source] = await ctx.db
    .select({
      file: s.files,
      storage: s.storageLocations,
      rep: s.representations,
      detail: details,
    })
    .from(s.representations)
    .innerJoin(
      s.representationFiles,
      eq(s.representationFiles.representationId, s.representations.id),
    )
    .innerJoin(s.files, eq(s.files.id, s.representationFiles.fileId))
    .innerJoin(
      s.storageLocations,
      eq(s.storageLocations.id, s.files.storageLocationId),
    )
    .innerJoin(details, eq(details.representationId, s.representations.id))
    .where(
      and(
        eq(s.representations.id, rep),
        eq(s.representations.domainModule, "comics"),
        isNull(s.representations.unavailableAt),
        isNull(s.representations.removedAt),
        sql`(${s.representationFiles.role} is null or ${s.representationFiles.role}='primary')`,
      ),
    )
    .limit(2)
    .then((rows) => (rows.length === 1 ? rows : []));
  if (!source || !ids.includes(source.file.id) || !source.rep.manifestationId)
    throw new NotFoundError();
  const { file, storage, detail } = source;
  const adapter = ctx.files.getStorageService().getAdapter(storage.id);
  const format = source.rep.format.toLowerCase();
  const archive = detail.archive ?? {};
  const actions: ComicArchiveAction[] = [];
  if (
    storage.kind === "managed" &&
    adapter.kind === "managed" &&
    adapter.operations.write &&
    storage.operations.write &&
    storage.processingEnabled &&
    !storage.externalManager &&
    file.checksum &&
    [P.COMICS_WRITE, P.INGEST_WRITE, P.JOBS_ENQUEUE, P.STORAGE_WRITE].every(
      (p) => perms.has(p),
    )
  ) {
    if (format === "cbz") {
      if ((archive.backups?.length ?? 0) < 10) actions.push("write");
      if (archive.backups?.length) actions.push("restore");
    } else if (["cbr", "cb7"].includes(format) && !archive.converted)
      actions.push("convert");
  }
  return {
    ...source,
    adapter,
    format,
    archive,
    actions,
    full: await adapter.resolve(file.relativePath),
  };
}
async function inspect(
  ctx: AppContext,
  userId: string,
  comicId: string,
  rep: string,
) {
  const src = await sourceFor(ctx, userId, comicId, rep);
  const contents = await archiveContents(src.full, src.format, ctx.config);
  const metadata = await ctx.comics.getComicInfoForUser(userId, comicId);
  const preview = digest([
    src.file.id,
    src.file.checksum,
    contents.revision,
    metadata,
    src.archive.backups ?? [],
  ]);
  return { src, contents, metadata, preview };
}
export async function previewArchive(
  ctx: AppContext,
  userId: string,
  comicId: string,
  rep: string,
) {
  const { src, contents, metadata, preview } = await inspect(
    ctx,
    userId,
    comicId,
    rep,
  );
  const { xml, original } = await portableXml(
    src.full,
    contents.entries,
    metadata,
  );
  return {
    preview,
    xml,
    original,
    actions: src.actions.filter((a) => a !== "write" || xml !== original),
    format: src.format,
    pageCount: contents.images.length,
    backupCount: src.archive.backups?.length ?? 0,
    converted: !!src.archive.converted,
    interrupted: !!src.archive.pending,
  };
}
export async function archiveStatus(
  ctx: AppContext,
  userId: string,
  comicId: string,
  rep: string,
) {
  await ctx.comics.listDownloadFilesForUser(userId, comicId, rep);
  const row = await ctx.db.query.jobRuns.findFirst({
    where: and(
      eq(s.jobRuns.type, JOB_TYPES.MEDIA_CONVERT),
      eq(s.jobRuns.taskKey, rep),
      eq(s.jobRuns.actorUserId, userId),
    ),
    orderBy: desc(s.jobRuns.createdAt),
    columns: { status: true, payload: true },
  });
  return {
    status: row?.status ?? null,
    action: row?.payload?.archiveAction ?? null,
  };
}
export async function queueArchive(
  ctx: AppContext,
  userId: string,
  input: unknown,
) {
  const op = operation.parse(input);
  const src = await sourceFor(ctx, userId, op.comicId, op.representationId);
  if (!src.actions.includes(op.archiveAction)) throw new ForbiddenError();
  return ctx.jobs.enqueue(
    JOB_TYPES.MEDIA_CONVERT,
    { ...op, userId, targetFormat: "cbz", validateOutput: true },
    { actorUserId: userId, trigger: "manual" },
  );
}

export async function runComicArchiveJob(
  ctx: AppContext,
  payload: Record<string, unknown>,
  signal: AbortSignal,
) {
  const op = operation.parse(payload);
  const id = z.string().uuid().parse(payload.feyloreJobId);
  const run = await ctx.db.query.jobRuns.findFirst({
    where: eq(s.jobRuns.id, id),
  });
  if (
    !run?.actorUserId ||
    run.actorUserId !== payload.userId ||
    run.type !== JOB_TYPES.MEDIA_CONVERT ||
    run.taskKey !== op.representationId ||
    digest(operation.parse(run.payload)) !== digest(op)
  )
    throw new ForbiddenError();
  try {
    await publish(ctx, run.actorUserId, op, id, signal);
  } catch (error) {
    if (
      error instanceof ForbiddenError ||
      error instanceof ConflictError ||
      error instanceof ValidationError
    )
      throw error;
    if ((error as NodeJS.ErrnoException)?.code === "ENOSPC")
      throw new ValidationError("Insufficient managed storage");
    throw new ValidationError(
      "Archive processing failed. Verify the source, free space and archive reader before retrying.",
    );
  }
}

// An immutable new file and an atomic link switch keep in-flight readers and
// original files intact. A durable reservation identifies crash leftovers.
async function publish(
  ctx: AppContext,
  user: string,
  op: Operation,
  id: string,
  signal: AbortSignal,
) {
  const { representationId: rep, comicId, archiveAction: action } = op;
  const lock = await ctx.db.$client.connect();
  try {
    const result = await lock.query(
      "select pg_try_advisory_lock(hashtextextended($1,0)) as acquired",
      ["archive:" + rep],
    );
    if (!result.rows[0].acquired)
      throw new ConflictError("Another archive operation is running");
    try {
      signal.throwIfAborted();
      const { src, contents, metadata, preview } = await inspect(
        ctx,
        user,
        comicId,
        rep,
      );
      const { archive, adapter, storage, file, detail } = src;
      if (archive.operation === id) return;
      if (!src.actions.includes(action)) throw new ForbiddenError();
      if (
        preview !== op.preview ||
        (detail.contentRevision && contents.revision !== detail.contentRevision)
      )
        throw new ConflictError("Archive or metadata changed. Preview again.");
      adapter.assertWritable();
      const verify = async (full: string, checksum: string | null) => {
        const hash = await hashFileOnce(full, { signal });
        if (hash.checksum !== checksum)
          throw new ConflictError("Archive changed outside Feylore");
        return hash;
      };
      await verify(src.full, file.checksum);
      const backups = [...(archive.backups ?? [])];
      const next = {
        ...archive,
        operation: id,
        revision: contents.revision,
        pending: undefined,
      };
      const key = eq(details.representationId, rep);
      const directory = path.posix.dirname(file.relativePath);
      const output = (token: string) =>
        path.posix.join(
          directory,
          "feylore-" + z.string().uuid().parse(token) + ".cbz",
        );
      if (archive.pending) {
        if (archive.pending.location !== storage.id)
          throw new ConflictError(
            "Interrupted archive moved to another location",
          );
        const prior = output(archive.pending.token);
        const registered = await ctx.db.query.files.findFirst({
          where: and(
            eq(s.files.storageLocationId, storage.id),
            eq(s.files.relativePath, prior),
          ),
        });
        if (registered)
          throw new ConflictError("Reserved output already registered");
        for (const relative of [prior + ".part", prior])
          await fs.rm(await adapter.resolve(relative), { force: true });
      }
      const token = randomUUID(),
        relative = output(token);
      let targetId: string;
      let added: typeof s.files.$inferInsert | undefined;
      if (action === "restore") {
        targetId = backups.pop()!;
        const backup = await ctx.db.query.files.findFirst({
          where: and(
            eq(s.files.id, targetId),
            eq(s.files.storageLocationId, storage.id),
            isNull(s.files.missingAt),
          ),
        });
        if (!backup) throw new ConflictError("Original archive unavailable");
        const full = await adapter.resolve(backup.relativePath);
        await verify(full, backup.checksum);
        const previous = await archiveContents(full, "cbz", ctx.config);
        if (previous.revision !== contents.revision)
          throw new ConflictError("Page identity differs");
        await verifyArchiveEntries(full, previous.entries, signal);
        next.backups = backups;
      } else {
        const xml =
          action === "write"
            ? await portableXml(src.full, contents.entries, metadata)
            : undefined;
        if (xml && xml.xml === xml.original) return;
        const dest = await adapter.resolve(relative),
          temp = await adapter.resolve(relative + ".part");
        if (
          (await adapter.exists(relative)) ||
          (await adapter.exists(relative + ".part"))
        )
          throw new ConflictError("Output already exists");
        await ctx.db
          .update(details)
          .set({
            archive: { ...archive, pending: { token, location: storage.id } },
          })
          .where(key);
        try {
          const built = await buildCbz(
            src.full,
            contents.entries,
            temp,
            ctx.config,
            signal,
            xml,
          );
          if (contents.revision !== built.revision)
            throw new ConflictError("Output page identities differ");
          const hash = await hashFileOnce(temp, { signal });
          await verify(src.full, file.checksum);
          signal.throwIfAborted();
          await fs.link(temp, dest);
          targetId = randomUUID();
          added = {
            id: targetId,
            storageLocationId: storage.id,
            relativePath: relative,
            size: hash.size,
            checksum: hash.checksum,
            mediaType: "application/vnd.comicbook+zip",
          };
        } finally {
          await fs.rm(temp, { force: true });
        }
        if (action === "write") next.backups = [...backups, file.id];
        else next.converted = randomUUID();
      }
      const current = await sourceFor(ctx, user, comicId, rep);
      if (
        !current.actions.includes(action) ||
        current.file.id !== file.id ||
        current.storage.revision !== storage.revision
      )
        throw new ForbiddenError();
      if (
        digest(await ctx.comics.getComicInfoForUser(user, comicId)) !==
        digest(metadata)
      )
        throw new ConflictError("Metadata changed");
      signal.throwIfAborted();
      await ctx.db.transaction(async (tx) => {
        const [locked] = await tx
          .select()
          .from(details)
          .where(key)
          .for("update");
        if (
          !locked ||
          locked.updatedAt.getTime() !== detail.updatedAt.getTime()
        )
          throw new ConflictError("Corrections changed");
        if (added) await tx.insert(s.files).values(added);
        if (action === "convert") {
          const child = next.converted!;
          await tx
            .insert(s.representations)
            .values({
              id: child,
              manifestationId: src.rep.manifestationId,
              domainModule: "comics",
              format: "cbz",
            });
          await tx
            .insert(s.representationFiles)
            .values({
              representationId: child,
              fileId: targetId,
              role: "primary",
            });
          await tx
            .insert(details)
            .values({
              ...detail,
              representationId: child,
              archive: { source: rep, revision: contents.revision },
              contentRevision: contents.revision,
            });
        } else {
          const changed = await tx
            .update(s.representationFiles)
            .set({ fileId: targetId })
            .where(
              and(
                eq(s.representationFiles.representationId, rep),
                eq(s.representationFiles.fileId, file.id),
              ),
            )
            .returning();
          if (changed.length !== 1)
            throw new ConflictError("Source file changed");
        }
        await tx
          .update(details)
          .set({
            archive: next,
            contentRevision: contents.revision,
            updatedAt: new Date(),
          })
          .where(key);
        await tx
          .update(s.representations)
          .set({ updatedAt: new Date() })
          .where(eq(s.representations.id, rep));
      });
    } finally {
      await lock.query("select pg_advisory_unlock(hashtextextended($1,0))", [
        "archive:" + rep,
      ]);
    }
  } finally {
    lock.release();
  }
}
