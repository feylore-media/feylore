import { randomUUID } from "node:crypto";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { and, asc, eq, isNull, sql } from "drizzle-orm";
import { z } from "zod";
import type { AppContext } from "../../context.js";
import * as s from "../../db/schema.js";
import {
  ForbiddenError,
  NotFoundError,
  ValidationError,
} from "../../../shared/errors.js";
import { PERMISSIONS } from "../../../shared/permissions.js";
import { hashFileOnce, placeManagedFile } from "../intake/storage-placement.js";
import { upsertFileRow } from "../intake/identity-utils.js";
import { JOB_TYPES } from "../jobs/types.js";
import { playbackChaptersSchema } from "../../../shared/playback.js";

type PlaybackChapter = z.infer<typeof playbackChaptersSchema>[number];

const execFileAsync = promisify(execFile);

export const m4bChapterInputSchema = z.object({
  title: z.string().min(1).max(500),
  startSeconds: z.number().finite().min(0),
  endSeconds: z.number().finite().min(0).optional(),
});

export const m4bWriteRequestSchema = z.object({
  title: z.string().min(1).max(500).optional(),
  subtitle: z.string().max(500).optional(),
  authors: z.array(z.string().min(1).max(200)).optional(),
  narrators: z.array(z.string().min(1).max(200)).optional(),
  chapters: z.array(m4bChapterInputSchema).max(10000).optional(),
  coverFileId: z.string().uuid().optional().nullable(),
});

export const m4bRestoreRequestSchema = z.object({
  snapshotId: z.string().min(1).max(128),
});

export interface M4bSnapshotRecord {
  id: string;
  createdAt: string;
  action: "original" | "convert" | "write" | "restore";
  representationId: string;
  fileId: string;
  chapters: PlaybackChapter[];
  metadata: {
    title?: string;
    authors?: string[];
    narrators?: string[];
  };
}

export interface FfmpegRunnerInput {
  ffmpegPath: string;
  inputFiles: string[];
  metadataFile: string;
  coverFile?: string;
  outputFile: string;
  reencode: boolean;
  signal: AbortSignal;
}

export type FfmpegRunner = (input: FfmpegRunnerInput) => Promise<void>;

export async function defaultFfmpegRunner(
  input: FfmpegRunnerInput,
): Promise<void> {
  input.signal.throwIfAborted();
  const workDir = path.dirname(input.outputFile);
  const concatPath = path.join(workDir, "concat.txt");
  const concatLines = input.inputFiles.map(
    (file) => `file '${file.replace(/'/g, "'\\''")}'`,
  );
  await fs.writeFile(concatPath, concatLines.join("\n"), "utf8");

  const args: string[] = [
    "-y",
    "-protocol_whitelist",
    "file",
    "-f",
    "concat",
    "-safe",
    "0",
    "-i",
    concatPath,
    "-i",
    input.metadataFile,
  ];
  if (input.coverFile) {
    args.push("-i", input.coverFile);
  }
  args.push("-map", "0:a", "-map_metadata", "1", "-map_chapters", "1");
  if (input.coverFile) {
    args.push(
      "-map",
      "2:v",
      "-disposition:v:0",
      "attached_pic",
      "-c:v",
      "copy",
    );
  }
  if (input.reencode) {
    args.push("-c:a", "aac", "-b:a", "128k");
  } else {
    args.push("-c:a", "copy");
  }
  args.push("-movflags", "+faststart", input.outputFile);

  try {
    await execFileAsync(input.ffmpegPath, args, {
      signal: input.signal,
      timeout: 30 * 60 * 1000,
      maxBuffer: 4 * 1024 * 1024,
      windowsHide: true,
    });
  } catch (err) {
    const code = (err as NodeJS.ErrnoException)?.code;
    if (code === "ENOENT") {
      throw new ValidationError(
        "ffmpeg binary is unavailable; configure ffmpegPath in Media Processing settings",
      );
    }
    throw err;
  }
}

let customFfmpegRunner: FfmpegRunner | null = null;

/** Test seam for deterministic M4B packaging and failure-injection tests. */
export function setM4bFfmpegRunnerForTest(runner: FfmpegRunner | null) {
  customFfmpegRunner = runner;
}

function escapeFfmetadata(value: string): string {
  return value.replace(/[=;#\\\n]/g, (ch) => (ch === "\n" ? " " : `\\${ch}`));
}

/** Builds FFMETADATA1 content with audiobook tags and millisecond chapters. */
export function buildFfmetadataContent(input: {
  title?: string;
  authors?: string[];
  narrators?: string[];
  chapters: Array<{ title: string; startSeconds: number; endSeconds?: number }>;
}): string {
  const lines: string[] = [";FFMETADATA1"];
  if (input.title) lines.push(`title=${escapeFfmetadata(input.title)}`);
  if (input.authors?.length) {
    lines.push(`artist=${escapeFfmetadata(input.authors.join(", "))}`);
  }
  if (input.narrators?.length) {
    lines.push(`composer=${escapeFfmetadata(input.narrators.join(", "))}`);
  }
  for (let i = 0; i < input.chapters.length; i += 1) {
    const ch = input.chapters[i]!;
    const startMs = Math.max(0, Math.round(ch.startSeconds * 1000));
    const nextStart =
      ch.endSeconds ??
      input.chapters[i + 1]?.startSeconds ??
      ch.startSeconds + 1;
    const endMs = Math.max(startMs + 1, Math.round(nextStart * 1000));
    lines.push(
      "",
      "[CHAPTER]",
      "TIMEBASE=1/1000",
      `START=${startMs}`,
      `END=${endMs}`,
      `title=${escapeFfmetadata(ch.title)}`,
    );
  }
  return `${lines.join("\n")}\n`;
}

/**
 * Converts a track-scoped playback position into a cumulative M4B timeline
 * position when exact track durations are known. Returns null when durations
 * are missing so callers never fabricate approximate positions.
 */
export function mapTimelinePositionToM4b(
  trackDurationsSeconds: Array<number | undefined>,
  locator: { trackIndex?: number; positionSeconds?: number },
): { positionSeconds: number; totalDurationSeconds: number } | null {
  if (trackDurationsSeconds.length === 0) return null;
  if (
    trackDurationsSeconds.some(
      (d) => typeof d !== "number" || !Number.isFinite(d) || d <= 0,
    )
  ) {
    return null;
  }
  const durations = trackDurationsSeconds as number[];
  const totalDurationSeconds = durations.reduce((sum, d) => sum + d, 0);
  const trackIdx = Math.max(
    0,
    Math.min(locator.trackIndex ?? 0, durations.length - 1),
  );
  const offset = durations.slice(0, trackIdx).reduce((sum, d) => sum + d, 0);
  const localPos = Math.max(0, locator.positionSeconds ?? 0);
  return {
    positionSeconds: Math.min(totalDurationSeconds, offset + localPos),
    totalDurationSeconds,
  };
}

const SNAPSHOT_PROVIDER = "feylore.m4b_snapshots";

async function loadSnapshots(
  ctx: AppContext,
  audiobookId: string,
): Promise<M4bSnapshotRecord[]> {
  const row = await ctx.db.query.metadataRecords.findFirst({
    where: and(
      eq(s.metadataRecords.subjectType, "audiobook"),
      eq(s.metadataRecords.subjectId, audiobookId),
      eq(s.metadataRecords.providerKey, SNAPSHOT_PROVIDER),
    ),
  });
  const list = (row?.payload as { snapshots?: M4bSnapshotRecord[] } | null)
    ?.snapshots;
  return Array.isArray(list) ? list : [];
}

async function saveSnapshots(
  ctx: AppContext,
  audiobookId: string,
  snapshots: M4bSnapshotRecord[],
) {
  const bounded = snapshots.slice(-10);
  const existing = await ctx.db.query.metadataRecords.findFirst({
    where: and(
      eq(s.metadataRecords.subjectType, "audiobook"),
      eq(s.metadataRecords.subjectId, audiobookId),
      eq(s.metadataRecords.providerKey, SNAPSHOT_PROVIDER),
    ),
  });
  if (existing) {
    await ctx.db
      .update(s.metadataRecords)
      .set({ payload: { snapshots: bounded }, fetchedAt: new Date() })
      .where(eq(s.metadataRecords.id, existing.id));
    return;
  }
  await ctx.db.insert(s.metadataRecords).values({
    id: randomUUID(),
    subjectType: "audiobook",
    subjectId: audiobookId,
    providerKey: SNAPSHOT_PROVIDER,
    payload: { snapshots: bounded },
  });
}

async function requireAccessibleAudiobookRep(
  ctx: AppContext,
  userId: string,
  audiobookRef: string,
  representationId: string,
) {
  const ab = await ctx.audiobooks
    .getAudiobook(audiobookRef)
    .catch(() => ctx.audiobooks.getAudiobookByRef(audiobookRef));
  await ctx.audiobooks.ensureUserAccess(userId, ab.id);
  const rep = await ctx.representations.get(representationId);
  if (rep.domainModule !== "audiobooks" || rep.unavailableAt || rep.removedAt) {
    throw new NotFoundError("Audiobook representation not available");
  }
  const files = await ctx.db
    .select({
      file: s.files,
      sortOrder: s.representationFiles.sortOrder,
    })
    .from(s.representationFiles)
    .innerJoin(s.files, eq(s.files.id, s.representationFiles.fileId))
    .where(
      and(
        eq(s.representationFiles.representationId, representationId),
        sql`(${s.representationFiles.role} IS NULL OR ${s.representationFiles.role} = 'content' OR ${s.representationFiles.role} = 'primary')`,
      ),
    )
    .orderBy(asc(s.representationFiles.sortOrder));
  if (!files.length) {
    throw new NotFoundError("No audio files attached to representation");
  }
  return { audiobook: ab, rep, files: files.map((f) => f.file) };
}

export async function getAudiobookM4bStatus(
  ctx: AppContext,
  userId: string,
  audiobookRef: string,
  representationId: string,
) {
  const { audiobook, rep, files } = await requireAccessibleAudiobookRep(
    ctx,
    userId,
    audiobookRef,
    representationId,
  );
  const snapshots = await loadSnapshots(ctx, audiobook.id);
  const allConvertJobs = await ctx.jobs.list({
    type: JOB_TYPES.MEDIA_CONVERT,
    limit: 20,
  });
  const jobs = allConvertJobs.data
    .filter((j) => {
      const p = (j as { payload?: Record<string, unknown> | null }).payload;
      return p?.representationId === representationId;
    })
    .slice(0, 5)
    .map((j) => ({
      id: j.id,
      status: j.status,
      errorMessage:
        (j as { error?: string | null; lastError?: string | null }).error ??
        (j as { lastError?: string | null }).lastError ??
        null,
      createdAt: j.createdAt.toISOString(),
      completedAt: j.completedAt?.toISOString() ?? null,
    }));

  const techRows = await ctx.db
    .select()
    .from(s.fileTechnicalMetadata)
    .where(eq(s.fileTechnicalMetadata.fileId, files[0]!.id));
  const chaptersParsed = playbackChaptersSchema.safeParse(
    techRows[0]?.payload?.chapters,
  );

  return {
    audiobookId: audiobook.id,
    representationId: rep.id,
    format: rep.format,
    fileCount: files.length,
    sourcePlayable: !rep.unavailableAt && files.length > 0,
    chapters: chaptersParsed.success ? chaptersParsed.data : [],
    snapshots,
    jobs,
  };
}

export async function enqueueAudiobookM4bJob(
  ctx: AppContext,
  userId: string,
  audiobookRef: string,
  representationId: string,
  action: "convert" | "write" | "restore",
  extra: Record<string, unknown> = {},
) {
  const perms = await ctx.authz.loadUserPermissions(userId);
  if (
    !perms.has(PERMISSIONS.AUDIOBOOKS_WRITE) ||
    !perms.has(PERMISSIONS.INGEST_WRITE)
  ) {
    throw new ForbiddenError();
  }
  const { audiobook } = await requireAccessibleAudiobookRep(
    ctx,
    userId,
    audiobookRef,
    representationId,
  );
  return ctx.jobs.enqueue(
    JOB_TYPES.MEDIA_CONVERT,
    {
      userId,
      audiobookId: audiobook.id,
      representationId,
      targetFormat: "m4b",
      audiobookAction: action,
      ...extra,
    },
    { actorUserId: userId, trigger: "manual" },
  );
}

export async function runAudiobookM4bJob(
  ctx: AppContext,
  payload: Record<string, unknown>,
  signal: AbortSignal,
) {
  const userId = String(payload.userId ?? "");
  const audiobookId = String(payload.audiobookId ?? "");
  const representationId = String(payload.representationId ?? "");
  const action = String(payload.audiobookAction ?? "convert") as
    "convert" | "write" | "restore";

  const { audiobook, rep, files } = await requireAccessibleAudiobookRep(
    ctx,
    userId,
    audiobookId,
    representationId,
  );

  if (action === "restore") {
    const snapshotId = String(payload.snapshotId ?? "");
    const snapshots = await loadSnapshots(ctx, audiobook.id);
    const snap = snapshots.find((item) => item.id === snapshotId);
    if (!snap) throw new NotFoundError("M4B snapshot not found");

    const file = await ctx.files.getFile(snap.fileId);
    if (!file) throw new NotFoundError("Snapshot file no longer exists");

    // Atomically switch representation_files back to the snapshot file,
    // preserving progress and bookmarks on the representation.
    const client = await ctx.db.$client.connect();
    try {
      await client.query("BEGIN");
      await client.query(
        `DELETE FROM representation_files WHERE representation_id = $1`,
        [representationId],
      );
      await client.query(
        `INSERT INTO representation_files (representation_id, file_id, role, sort_order)
         VALUES ($1, $2, 'content', 0)`,
        [representationId, snap.fileId],
      );
      await client.query("COMMIT");
    } catch (err) {
      await client.query("ROLLBACK").catch(() => {});
      throw err;
    } finally {
      client.release();
    }
    return { restoredSnapshotId: snapshotId, representationId };
  }

  const managedId = await ctx.files.getManagedStorageLocationId();
  if (!managedId) throw new NotFoundError("No managed storage location");
  const storage = ctx.files.getStorageService();
  const managedAdapter = storage.get(managedId);

  const settings = await ctx.intake.settings.getProcessingSettings();
  const ffmpegPath = settings.ffmpegPath || "ffmpeg";
  const runner = customFfmpegRunner ?? defaultFfmpegRunner;

  const detail = await ctx.audiobooks.getAudiobookDetail(audiobook.id, userId);
  const writeInput =
    action === "write"
      ? m4bWriteRequestSchema.parse(payload.writeInput ?? {})
      : {};

  // Gather source files & cumulative chapters
  const inputPaths: string[] = [];
  const trackDurations: Array<number | undefined> = [];
  const derivedChapters: PlaybackChapter[] = [];
  let cumulativeOffset = 0;

  for (let i = 0; i < files.length; i += 1) {
    const f = files[i]!;
    const adapter = storage.get(f.storageLocationId);
    inputPaths.push(await adapter.resolve(f.relativePath));

    const tech = await ctx.db.query.fileTechnicalMetadata.findFirst({
      where: eq(s.fileTechnicalMetadata.fileId, f.id),
    });
    const dur =
      typeof tech?.payload?.durationSeconds === "number"
        ? tech.payload.durationSeconds
        : undefined;
    trackDurations.push(dur);

    const parsedCh = playbackChaptersSchema.safeParse(tech?.payload?.chapters);
    if (parsedCh.success && parsedCh.data.length > 0) {
      for (const ch of parsedCh.data) {
        derivedChapters.push({
          title: ch.title,
          startSeconds: cumulativeOffset + ch.startSeconds,
          endSeconds:
            ch.endSeconds != null
              ? cumulativeOffset + ch.endSeconds
              : undefined,
        });
      }
    } else if (dur != null && files.length > 1) {
      derivedChapters.push({
        title: `Part ${i + 1}`,
        startSeconds: cumulativeOffset,
        endSeconds: cumulativeOffset + dur,
      });
    }
    if (dur != null) cumulativeOffset += dur;
  }

  const finalChapters: PlaybackChapter[] =
    writeInput.chapters && writeInput.chapters.length > 0
      ? writeInput.chapters.map((c) => ({
          title: c.title,
          startSeconds: c.startSeconds,
          endSeconds: c.endSeconds,
        }))
      : derivedChapters;

  const workDir = await fs.mkdtemp(path.join(os.tmpdir(), "feylore-m4b-"));
  try {
    const metadataPath = path.join(workDir, "ffmetadata.txt");
    await fs.writeFile(
      metadataPath,
      buildFfmetadataContent({
        title: writeInput.title ?? detail.title,
        authors: writeInput.authors ?? detail.authors.map((a) => a.name),
        narrators: writeInput.narrators ?? detail.narrators.map((n) => n.name),
        chapters: finalChapters,
      }),
      "utf8",
    );

    let coverFilePath: string | undefined;
    const coverId = writeInput.coverFileId ?? detail.coverFileId;
    if (coverId) {
      try {
        const coverFile = await ctx.files.getFile(coverId);
        coverFilePath = await storage
          .get(coverFile.storageLocationId)
          .resolve(coverFile.relativePath);
      } catch {
        coverFilePath = undefined;
      }
    }

    const outputPath = path.join(workDir, `${audiobook.slug}.m4b`);
    await runner({
      ffmpegPath,
      inputFiles: inputPaths,
      metadataFile: metadataPath,
      coverFile: coverFilePath,
      outputFile: outputPath,
      reencode: rep.format.toLowerCase() !== "m4b",
      signal,
    });

    const hashed = await hashFileOnce(outputPath, {
      hashEnabled: true,
      signal,
    });
    const targetRel = path.posix.join(
      "converted",
      "audiobooks",
      `${Date.now().toString(36)}-${randomUUID().slice(0, 8)}`,
      `${audiobook.slug}.m4b`,
    );
    const placed = await placeManagedFile({
      sourceFullPath: outputPath,
      sourceSize: hashed.size,
      sourceChecksum: hashed.checksum,
      destAdapter: managedAdapter,
      destStorageLocationId: managedId,
      targetRelativePath: targetRel,
      signal,
    });

    const snapshots = await loadSnapshots(ctx, audiobook.id);
    if (snapshots.length === 0 && files.length === 1) {
      snapshots.push({
        id: "original",
        createdAt: new Date().toISOString(),
        action: "original",
        representationId,
        fileId: files[0]!.id,
        chapters: derivedChapters,
        metadata: {
          title: detail.title,
          authors: detail.authors.map((a) => a.name),
          narrators: detail.narrators.map((n) => n.name),
        },
      });
    }

    const client = await ctx.db.$client.connect();
    let newRepId = representationId;
    let newFileId = "";
    try {
      await client.query("BEGIN");
      newFileId = await upsertFileRow(client, {
        storageLocationId: placed.storageLocationId,
        relativePath: placed.relativePath,
        size: placed.size,
        checksum: placed.checksum,
        mediaType: "audio/mp4",
        mtimeMs: Date.now(),
      });

      const totalDur = trackDurations.every(
        (d): d is number => typeof d === "number" && d > 0,
      )
        ? trackDurations.reduce((a, b) => a + b, 0)
        : undefined;

      await client.query(
        `DELETE FROM file_technical_metadata WHERE file_id = $1`,
        [newFileId],
      );
      await client.query(
        `INSERT INTO file_technical_metadata (id, file_id, extractor, payload)
         VALUES ($1, $2, 'media.convert.m4b', $3::jsonb)`,
        [
          randomUUID(),
          newFileId,
          JSON.stringify({
            format: "m4b",
            ...(totalDur != null ? { durationSeconds: totalDur } : {}),
            ...(finalChapters.length > 0 ? { chapters: finalChapters } : {}),
          }),
        ],
      );

      if (action === "convert") {
        // Keep original representation active and intact; add M4B representation
        // under the same manifestation so playback & source files are preserved.
        newRepId = randomUUID();
        await client.query(
          `INSERT INTO representations (id, manifestation_id, format, domain_module, status)
           VALUES ($1, $2, 'm4b', 'audiobooks', 'active')`,
          [newRepId, rep.manifestationId],
        );
        await client.query(
          `INSERT INTO representation_files (representation_id, file_id, role, sort_order)
           VALUES ($1, $2, 'content', 0)`,
          [newRepId, newFileId],
        );
      } else {
        // Atomic link switch on the M4B representation, keeping previous file in snapshot history
        await client.query(
          `DELETE FROM representation_files WHERE representation_id = $1`,
          [representationId],
        );
        await client.query(
          `INSERT INTO representation_files (representation_id, file_id, role, sort_order)
           VALUES ($1, $2, 'content', 0)`,
          [representationId, newFileId],
        );
      }
      await client.query("COMMIT");
    } catch (err) {
      await client.query("ROLLBACK").catch(() => {});
      throw err;
    } finally {
      client.release();
    }

    // Exact timeline conversion for representation_progress when converting source -> M4B
    if (action === "convert" && newRepId !== representationId) {
      const userProgRows = await ctx.db
        .select()
        .from(s.representationProgress)
        .where(
          and(
            eq(s.representationProgress.workType, "audiobook"),
            eq(s.representationProgress.workId, audiobook.id),
            eq(s.representationProgress.representationId, representationId),
          ),
        );
      for (const row of userProgRows) {
        const prov = row.nativeProvenanceJson as {
          rawValue?: { trackIndex?: number; positionSeconds?: number };
        } | null;
        const loc = (prov?.rawValue ?? row.locatorJson) as {
          trackIndex?: number;
          positionSeconds?: number;
        };
        const mapped = mapTimelinePositionToM4b(trackDurations, loc);
        if (mapped) {
          await ctx.readingProgress.setProgress(row.userId, newRepId, {
            locator: {
              type: "audio",
              position: Math.round(mapped.positionSeconds),
              totalProgression:
                mapped.totalDurationSeconds > 0
                  ? Math.min(
                      1,
                      mapped.positionSeconds / mapped.totalDurationSeconds,
                    )
                  : undefined,
            },
          });
        }
      }

      const existingProgress = await ctx.db
        .select()
        .from(s.representationProgress)
        .where(
          and(
            eq(s.representationProgress.representationId, representationId),
            isNull(s.representationProgress.completedAt),
          ),
        );
      for (const row of existingProgress) {
        const prov = row.nativeProvenanceJson as {
          rawValue?: { trackIndex?: number; positionSeconds?: number };
        } | null;
        const loc = (prov?.rawValue ?? row.locatorJson) as {
          trackIndex?: number;
          positionSeconds?: number;
        };
        const mapped = mapTimelinePositionToM4b(trackDurations, loc);
        if (mapped) {
          await ctx.readingProgress.setProgress(row.userId, newRepId, {
            locator: {
              type: "audio",
              position: Math.round(mapped.positionSeconds),
              totalProgression:
                mapped.totalDurationSeconds > 0
                  ? Math.min(
                      1,
                      mapped.positionSeconds / mapped.totalDurationSeconds,
                    )
                  : undefined,
            },
          });
        }
      }
    }

    snapshots.push({
      id: randomUUID(),
      createdAt: new Date().toISOString(),
      action,
      representationId: newRepId,
      fileId: newFileId,
      chapters: finalChapters,
      metadata: {
        title: writeInput.title ?? detail.title,
        authors: writeInput.authors ?? detail.authors.map((a) => a.name),
        narrators: writeInput.narrators ?? detail.narrators.map((n) => n.name),
      },
    });
    await saveSnapshots(ctx, audiobook.id, snapshots);

    return {
      sourceRepresentationId: representationId,
      newRepresentationId: newRepId,
      fileId: newFileId,
      chapters: finalChapters.length,
    };
  } finally {
    await fs.rm(workDir, { recursive: true, force: true }).catch(() => {});
  }
}

export async function resolveM4bExportFile(
  ctx: AppContext,
  userId: string,
  audiobookRef: string,
  representationId: string,
) {
  const { audiobook, rep, files } = await requireAccessibleAudiobookRep(
    ctx,
    userId,
    audiobookRef,
    representationId,
  );
  if (rep.format.toLowerCase() !== "m4b") {
    throw new ValidationError("Representation is not an M4B package");
  }
  const file = files[0]!;
  return {
    audiobook,
    file,
    filename: `${audiobook.slug}.m4b`,
  };
}
