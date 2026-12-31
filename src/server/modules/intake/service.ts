import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import * as schema from "../../db/schema.js";
import type { Database } from "../../db/client.js";
import type { AppConfig } from "../../config.js";
import type { FileService } from "../files/service.js";
import type { LibraryService } from "../libraries/service.js";
import type { JobService } from "../jobs/service.js";
import { JOB_TYPES } from "../jobs/types.js";
import {
  eligibleFormat,
  formatCandidate,
  libraryFormatModule,
} from "../../../shared/media-formats.js";
import {
  INTAKE_STAGING_DIRECTORIES,
  intakeOptionsSchema,
  type IntakeModule,
  type IntakeOptions,
  type IntakeOutcome,
  type IntakeSourceKind,
} from "../../../shared/intake.js";
import { renderDestinationTemplate } from "../../../shared/media-processing.js";
import { titleFromPath } from "../../../shared/subject.js";
import { normalizeRelativePath } from "../../security/paths.js";
import {
  ForbiddenError,
  NotFoundError,
  ValidationError,
} from "../../../shared/errors.js";
import {
  ArchiveSafetyError,
  IdentityReviewError,
  PublicationCapabilityUnavailableError,
} from "../media-extraction/errors.js";
import {
  extractArchiveToTempDir,
  inspectArchive,
} from "../media-extraction/archive.js";
import {
  extractComicMetadata,
  extractEpubMetadata,
  extractFb2,
  inspectPublication,
} from "../media-extraction/publications.js";
import {
  extractLocalAudio,
  inspectAudio,
  readEmbeddedAudioArtworkBuffer,
} from "../media-extraction/audio.js";
import { extractLocalVideo } from "../media-extraction/video.js";
import {
  discoverLocalVideoSidecars,
  readAndParseNfoFile,
} from "../video/local-media.js";
import { registerBookFile } from "../books/registration.js";
import { registerComicFile } from "../comics/registration.js";
import { registerAudiobookFiles } from "../audiobooks/registration.js";
import { registerMusicAlbum } from "../music/registration.js";
import { registerMovieFile } from "../movies/registration.js";
import { registerTvEpisodeFile } from "../tv/registration.js";
import { registerLocalPodcastFile } from "../podcasts/registration.js";
import {
  cleanupStaleTempFiles,
  hashFileOnce,
  placeManagedFile,
} from "./storage-placement.js";
import { ImportActivityService } from "./activity.js";
import { IntakeSettingsService } from "./presets.js";

export interface RegisterFileInput {
  userId: string;
  libraryId: string;
  sourceKind: IntakeSourceKind;
  sourceStorageLocationId?: string;
  sourceRelativePath?: string;
  /** Direct local path (e.g. temp upload file or extracted archive member). */
  localFullPath?: string;
  originalFilename: string;
  options?: Partial<IntakeOptions>;
  presetId?: string | null;
  recordActivity?: boolean;
  preConvert?: (
    inputPath: string,
    format: string,
    workDir: string,
    signal: AbortSignal,
  ) => Promise<{ outputPath: string; outputFilename: string }>;
  signal?: AbortSignal;
}

export interface RegisterFileResult {
  outcome: IntakeOutcome;
  activityId?: string;
  workType?: string;
  workId?: string;
  representationId?: string;
  fileId?: string;
  title?: string;
  reason?: string;
  hashPasses: number;
  children?: RegisterFileResult[];
}

export interface ScanDirectoryInput {
  userId: string;
  libraryId: string;
  storageLocationId: string;
  relativePath?: string;
  sourceKind?: IntakeSourceKind;
  presetId?: string | null;
  options?: Partial<IntakeOptions>;
  concurrency?: number;
  maxFiles?: number;
  recordActivity?: boolean;
  signal?: AbortSignal;
}

export interface ScanDirectoryResult {
  discovered: number;
  registered: number;
  duplicates: number;
  skipped: number;
  attention: number;
  failed: number;
  items: RegisterFileResult[];
}

const MAX_SCAN_DEPTH = 16;
const DEFAULT_MAX_SCAN_FILES = 10_000;
const DEFAULT_CONCURRENCY = 4;

/**
 * Lightweight intake service: single registration path for uploads, folder scans,
 * watched folders, and indexed imports.
 */
export class IntakeService {
  readonly activity: ImportActivityService;
  readonly settings: IntakeSettingsService;
  private preConvertHook?: RegisterFileInput["preConvert"];

  constructor(
    private readonly db: Database,
    private readonly config: AppConfig,
    private readonly files: FileService,
    private readonly libraries: LibraryService,
    private readonly jobs?: JobService,
  ) {
    this.activity = new ImportActivityService(db);
    this.settings = new IntakeSettingsService(db);
  }

  setPreConvertHook(hook: RegisterFileInput["preConvert"]) {
    this.preConvertHook = hook;
  }

  private async resolveLibraryAndModule(libraryId: string): Promise<{
    id: string;
    storageLocationId: string | null;
    module: IntakeModule;
  }> {
    const library = await this.libraries.getById(libraryId);
    if (!library) throw new NotFoundError("Library not found");
    const module = libraryFormatModule({
      contentType: library.contentType,
      intendedDomain: library.intendedDomain,
    });
    if (!module) {
      throw new ForbiddenError(
        `Library content type "${library.contentType}" does not support media intake`,
      );
    }
    return {
      id: library.id,
      storageLocationId: library.storageLocationId ?? null,
      module,
    };
  }

  private async resolveDestinationAdapter(
    libraryStorageId: string | null,
    storageMode: "managed" | "reference",
    sourceStorageId?: string,
  ) {
    const storage = this.files.getStorageService();
    if (storageMode === "reference") {
      if (!sourceStorageId) {
        throw new ForbiddenError(
          "Reference mode requires a configured source storage location",
        );
      }
      return {
        storageLocationId: sourceStorageId,
        adapter: storage.get(sourceStorageId),
      };
    }
    const targetId =
      libraryStorageId ?? (await this.files.getManagedStorageLocationId());
    if (!targetId) {
      throw new NotFoundError("No managed storage location is configured");
    }
    const adapter = storage.get(targetId);
    if (adapter.kind !== "managed") {
      const managedId = await this.files.getManagedStorageLocationId();
      if (!managedId) {
        throw new ForbiddenError(
          "Target storage location is not writable managed storage",
        );
      }
      return { storageLocationId: managedId, adapter: storage.get(managedId) };
    }
    return { storageLocationId: targetId, adapter };
  }

  private buildManagedRelativePath(
    module: IntakeModule,
    template: string | undefined,
    meta: {
      title: string;
      author?: string;
      artist?: string;
      album?: string;
      show?: string;
      season?: number;
      year?: string;
      filename: string;
      ext: string;
    },
  ): string {
    if (template) {
      return renderDestinationTemplate(template, {
        title: meta.title,
        author: meta.author,
        artist: meta.artist,
        album: meta.album,
        show: meta.show,
        season: meta.season,
        year: meta.year,
        filename: meta.filename,
        ext: meta.ext,
      });
    }
    const safeExt = meta.ext.replace(/^\./, "").toLowerCase() || "bin";
    const safeName = Array.from(path.basename(meta.filename))
      .map((ch) =>
        ch.charCodeAt(0) < 0x20 || /[<>:"/\\|?*]/.test(ch) ? "_" : ch,
      )
      .join("");
    return normalizeRelativePath(
      path.posix.join(
        module,
        `${Date.now().toString(36)}-${randomUUID().slice(0, 8)}`,
        safeName.endsWith(`.${safeExt}`) ? safeName : `${safeName}.${safeExt}`,
      ),
    );
  }

  private async enqueuePostRegistrationOps(input: {
    options: IntakeOptions;
    workType: string;
    workId: string;
    representationId?: string;
    activityId?: string;
  }): Promise<void> {
    if (!this.jobs) return;
    let queued = false;
    if (
      input.options.metadataMode !== "embedded-only" &&
      ["book", "audiobook", "album", "movie", "tv_episode"].includes(
        input.workType,
      )
    ) {
      await this.jobs
        .enqueue(JOB_TYPES.METADATA_ENRICHMENT_APPLY, {
          subjectType: input.workType,
          subjectId: input.workId,
          mode: input.options.metadataMode,
        })
        .catch(() => {});
      queued = true;
    }
    if (input.options.organizeAfterRegister && input.representationId) {
      await this.jobs
        .enqueue(JOB_TYPES.MEDIA_ORGANIZE, {
          representationId: input.representationId,
          template: input.options.destinationTemplate,
        })
        .catch(() => {});
      queued = true;
    }
    if (input.options.alignWithBookId && input.workType === "audiobook") {
      await this.jobs
        .enqueue(JOB_TYPES.MEDIA_ALIGN, {
          bookId: input.options.alignWithBookId,
          audiobookId: input.workId,
          audiobookRepresentationId: input.representationId,
        })
        .catch(() => {});
      queued = true;
    }
    if (queued && input.activityId) {
      await this.activity
        .updateProcessingStatus(input.activityId, "queued")
        .catch(() => {});
    }
  }

  /** Register a single file (or transport archive) through the unified lightweight path. */
  async registerFile(input: RegisterFileInput): Promise<RegisterFileResult> {
    const signal = input.signal ?? new AbortController().signal;
    const options = input.presetId
      ? await this.settings.resolveOptions(input.presetId, input.options)
      : intakeOptionsSchema.parse(input.options ?? {});
    const lib = await this.resolveLibraryAndModule(input.libraryId);
    const shouldRecord = input.recordActivity !== false;
    let hashPasses = 0;

    const record = async (
      outcome: IntakeOutcome,
      details: Partial<RegisterFileResult> = {},
    ): Promise<RegisterFileResult> => {
      let activityId: string | undefined;
      if (shouldRecord) {
        activityId = await this.activity
          .record({
            userId: input.userId,
            sourceKind: input.sourceKind,
            filename: input.originalFilename,
            module: lib.module,
            outcome,
            workType: details.workType ?? null,
            workId: details.workId ?? null,
            representationId: details.representationId ?? null,
            title: details.title ?? null,
            reason: details.reason ?? null,
          })
          .catch(() => undefined);
      }
      return { outcome, activityId, hashPasses, ...details };
    };

    try {
      // 1. Resolve source full path safely against authorized storage root (or temp upload)
      let sourceFullPath: string;
      let sourceHashEnabled = true;
      let normalizedSourceRel: string | undefined;

      if (input.sourceStorageLocationId && input.sourceRelativePath) {
        normalizedSourceRel = normalizeRelativePath(input.sourceRelativePath);
        const adapter = this.files
          .getStorageService()
          .get(input.sourceStorageLocationId);
        sourceFullPath = await adapter.resolve(normalizedSourceRel);
        sourceHashEnabled = adapter.hashEnabled;

        // Fast skip for repeated scans if file already registered with unchanged size+mtime
        if (
          input.sourceKind === "scan" &&
          options.duplicateHandling === "skip"
        ) {
          const stat = await fs.stat(sourceFullPath).catch(() => null);
          if (stat?.isFile()) {
            const existing = (
              await this.db.$client.query<{
                id: string;
                size: string | number;
                mtime: Date | null;
                work_id: string | null;
                work_type: string | null;
                rep_id: string | null;
              }>(
                `SELECT f.id, f.size, f.mtime, e.work_id, e.work_type, r.id rep_id
                 FROM files f
                 JOIN representation_files rf ON rf.file_id = f.id
                 JOIN representations r ON r.id = rf.representation_id
                 JOIN creative_work_manifestations m ON m.id = r.manifestation_id
                 JOIN creative_work_expressions e ON e.id = m.expression_id
                 JOIN library_memberships lm ON lm.user_id = $3
                   AND lm.target_id = e.work_id
                 WHERE f.storage_location_id = $1 AND f.relative_path = $2
                 LIMIT 1`,
                [
                  input.sourceStorageLocationId,
                  normalizedSourceRel,
                  input.userId,
                ],
              )
            ).rows[0];
            if (
              existing &&
              Number(existing.size) === stat.size &&
              existing.mtime &&
              Math.abs(existing.mtime.getTime() - stat.mtimeMs) < 1000
            ) {
              return record("skipped", {
                workType: existing.work_type ?? undefined,
                workId: existing.work_id ?? undefined,
                representationId: existing.rep_id ?? undefined,
                fileId: existing.id,
                reason: "unchanged_file",
              });
            }
          }
        }
      } else if (input.localFullPath) {
        sourceFullPath = input.localFullPath;
      } else {
        throw new Error(
          "Either source storage location/path or localFullPath is required",
        );
      }

      // 2. Check for transport archive (.zip / .rar / .7z) and unpack safely
      const candidate = formatCandidate(input.originalFilename);
      if (candidate?.role === "transport") {
        const format =
          candidate.id === "rar"
            ? ("rar" as const)
            : candidate.id === "7z"
              ? ("7z" as const)
              : undefined;
        const entries = await inspectArchive(sourceFullPath, this.config, {
          publicationMembers: true,
          format,
          signal,
        });
        const tempDir = await fs.mkdtemp(
          path.join(os.tmpdir(), "feylore-archive-"),
        );
        try {
          const extracted = await extractArchiveToTempDir(
            sourceFullPath,
            entries,
            tempDir,
            signal,
          );
          const mediaMembers = extracted.filter((m) =>
            Boolean(eligibleFormat(m.relativePath, lib.module)),
          );
          if (!mediaMembers.length) {
            return record("skipped", {
              reason: "archive_contains_no_eligible_media",
            });
          }
          const children: RegisterFileResult[] = [];
          for (const member of mediaMembers) {
            const child = await this.registerFile({
              userId: input.userId,
              libraryId: input.libraryId,
              sourceKind: input.sourceKind,
              localFullPath: member.fullPath,
              originalFilename: path.posix.basename(member.relativePath),
              options: { ...options, storageMode: "managed" },
              recordActivity: input.recordActivity,
              preConvert: input.preConvert,
              signal,
            });
            children.push(child);
            hashPasses += child.hashPasses;
          }
          const registeredCount = children.filter(
            (c) => c.outcome === "registered",
          ).length;
          return {
            outcome: registeredCount > 0 ? "registered" : children[0]!.outcome,
            hashPasses,
            children,
          };
        } finally {
          await fs
            .rm(tempDir, { recursive: true, force: true })
            .catch(() => {});
        }
      }

      // 3. Validate module eligibility
      const eligible = eligibleFormat(input.originalFilename, lib.module);
      if (!eligible) {
        return record("skipped", {
          reason: `unsupported_format_for_${lib.module}`,
        });
      }

      // 4. Single-pass SHA-256 hash & stat verification
      const hashed = await hashFileOnce(sourceFullPath, {
        hashEnabled: sourceHashEnabled,
        signal,
      });
      if (sourceHashEnabled) hashPasses += 1;

      // 5. Optional explicit pre-registration conversion (only when requested)
      let activeFullPath = sourceFullPath;
      let activeFilename = input.originalFilename;
      let activeHash = hashed;
      let preConvertTempDir: string | undefined;

      const preConvertFn = input.preConvert ?? this.preConvertHook;
      if (
        options.preConvertTo === "epub" &&
        ["mobi", "azw", "azw3", "fb2"].includes(eligible.id) &&
        preConvertFn
      ) {
        preConvertTempDir = await fs.mkdtemp(
          path.join(os.tmpdir(), "feylore-preconvert-"),
        );
        const converted = await preConvertFn(
          sourceFullPath,
          eligible.id,
          preConvertTempDir,
          signal,
        );
        activeFullPath = converted.outputPath;
        activeFilename = converted.outputFilename;
        activeHash = await hashFileOnce(activeFullPath, {
          hashEnabled: true,
          signal,
        });
        hashPasses += 1;
      }

      try {
        // 6. Inspect format safety + extract embedded metadata (100% DB-free)
        const result = await this.extractPlaceAndRegister({
          lib,
          input,
          options,
          activeFullPath,
          activeFilename,
          activeHash,
          normalizedSourceRel,
          signal,
          onCopyHash: () => {
            hashPasses += 1;
          },
        });

        const rec = await record(result.outcome, {
          workType: result.workType,
          workId: result.workId,
          representationId: result.representationId,
          fileId: result.fileId,
          title: result.title,
          reason: result.reason,
        });

        if (
          result.outcome === "registered" &&
          result.workType &&
          result.workId
        ) {
          await this.enqueuePostRegistrationOps({
            options,
            workType: result.workType,
            workId: result.workId,
            representationId: result.representationId,
            activityId: rec.activityId,
          });
        }
        return rec;
      } finally {
        if (preConvertTempDir) {
          await fs
            .rm(preConvertTempDir, { recursive: true, force: true })
            .catch(() => {});
        }
      }
    } catch (error) {
      if (error instanceof ArchiveSafetyError) {
        return record("attention", { reason: error.message });
      }
      if (error instanceof IdentityReviewError) {
        return record("attention", { reason: error.message });
      }
      if (error instanceof PublicationCapabilityUnavailableError) {
        return record("attention", { reason: error.message });
      }
      const message = error instanceof Error ? error.message : "Intake failed";
      return record("failed", { reason: message });
    }
  }

  private async extractPlaceAndRegister(ctx: {
    lib: { id: string; storageLocationId: string | null; module: IntakeModule };
    input: RegisterFileInput;
    options: IntakeOptions;
    activeFullPath: string;
    activeFilename: string;
    activeHash: { size: number; checksum: string; mtimeMs: number };
    normalizedSourceRel?: string;
    signal: AbortSignal;
    onCopyHash: () => void;
  }): Promise<Omit<RegisterFileResult, "hashPasses">> {
    const {
      lib,
      input,
      options,
      activeFullPath,
      activeFilename,
      activeHash,
      signal,
    } = ctx;
    const ext = path.extname(activeFilename).slice(1).toLowerCase();

    const place = async (meta: {
      title: string;
      author?: string;
      artist?: string;
      album?: string;
      show?: string;
      season?: number;
      year?: string;
      mediaType: string;
    }) => {
      if (
        options.storageMode === "reference" &&
        input.sourceStorageLocationId &&
        ctx.normalizedSourceRel &&
        activeFullPath ===
          (await this.files
            .getStorageService()
            .get(input.sourceStorageLocationId)
            .resolve(ctx.normalizedSourceRel))
      ) {
        return {
          storageLocationId: input.sourceStorageLocationId,
          relativePath: ctx.normalizedSourceRel,
          size: activeHash.size,
          checksum: activeHash.checksum,
          mediaType: meta.mediaType,
          mtimeMs: activeHash.mtimeMs,
        };
      }
      const dest = await this.resolveDestinationAdapter(
        lib.storageLocationId,
        "managed",
        input.sourceStorageLocationId,
      );
      const targetRelative = this.buildManagedRelativePath(
        lib.module,
        options.destinationTemplate,
        {
          ...meta,
          filename: activeFilename,
          ext,
        },
      );
      const placed = await placeManagedFile({
        sourceFullPath: activeFullPath,
        sourceSize: activeHash.size,
        sourceChecksum: activeHash.checksum,
        destAdapter: dest.adapter,
        destStorageLocationId: dest.storageLocationId,
        targetRelativePath: targetRelative,
        verifyManagedCopy: options.verifyManagedCopy,
        signal,
      });
      if (placed.verifiedCopyHash) ctx.onCopyHash();
      return {
        storageLocationId: placed.storageLocationId,
        relativePath: placed.relativePath,
        size: placed.size,
        checksum: placed.checksum,
        mediaType: meta.mediaType,
        mtimeMs: activeHash.mtimeMs,
      };
    };

    // Books / Comics / TTRPG
    if (["books", "comics", "ttrpg"].includes(lib.module)) {
      const inspected = await inspectPublication(
        activeFullPath,
        activeFilename,
        this.config,
        signal,
      );
      let title = titleFromPath(activeFilename);
      let subtitle: string | undefined;
      let description: string | undefined;
      let authors: string[] = [];
      let subjects: string[] = [];
      let language: string | undefined;
      let publisher: string | undefined;
      let series: string | undefined;
      let seriesNumber: string | undefined;
      let identifiers: Array<{ scheme?: string; value: string }> = [];
      let coverBytes: { buffer: Buffer; mediaType: string } | undefined;
      let comicIssueSortKey: string | undefined;
      let comicVolume: string | undefined;
      let comicAgeRating: string | undefined;
      let comicPageHints: Array<{
        image?: number;
        imageSize?: number;
        imageWidth?: number;
        imageHeight?: number;
        type?: string;
        bookmark?: string;
      }> = [];
      let comicTags: Array<{
        type: "character" | "team" | "location" | "tag";
        name: string;
      }> = [];
      let comicStoryArcs: Array<{ title: string; issueNumber?: string }> = [];
      let comicCreatorCredits: Array<{ name: string; role: string }> = [];
      let comicInfoJson: Record<string, unknown> | undefined;

      if (inspected.format === "epub" && inspected.entries) {
        const epub = await extractEpubMetadata(
          activeFullPath,
          inspected.entries,
          signal,
        );
        title = epub.bibliographic.title || title;
        subtitle = epub.bibliographic.subtitle;
        description = epub.bibliographic.description;
        authors = epub.bibliographic.authors;
        subjects = epub.bibliographic.subjects;
        language = epub.bibliographic.language;
        publisher = epub.bibliographic.publisher;
        identifiers = epub.bibliographic.identifiers;
        coverBytes = epub.coverBytes;
      } else if (inspected.format === "fb2") {
        const fb2 = await extractFb2(activeFullPath, signal);
        title = fb2.title;
        authors = fb2.authors;
        subjects = fb2.subjects;
        language = fb2.language;
        description = fb2.description;
        identifiers = fb2.identifiers;
      } else if (
        ["cbz", "cbr", "cb7"].includes(inspected.format) &&
        inspected.entries
      ) {
        const comic = await extractComicMetadata(
          activeFullPath,
          activeFilename,
          inspected.entries,
          signal,
        );
        title = comic.title;
        authors = comic.authors;
        subjects = comic.subjects;
        series = comic.series;
        seriesNumber = comic.seriesNumber;
        comicIssueSortKey = comic.issueSortKey;
        comicVolume = comic.volume;
        comicAgeRating = comic.ageRating;
        comicPageHints = comic.pages;
        comicCreatorCredits = comic.creatorCredits;
        comicInfoJson = comic.comicInfoJson;
        comicTags = [
          ...comic.characters.map((name) => ({
            type: "character" as const,
            name,
          })),
          ...comic.teams.map((name) => ({ type: "team" as const, name })),
          ...comic.locations.map((name) => ({
            type: "location" as const,
            name,
          })),
          ...(comic.mainCharacterOrTeam
            ? [{ type: "character" as const, name: comic.mainCharacterOrTeam }]
            : []),
          ...comic.tags.map((name) => ({ type: "tag" as const, name })),
        ];
        comicStoryArcs = comic.storyArcs.map((title, index) => ({
          title,
          issueNumber: comic.storyArcNumbers[index],
        }));
        publisher = comic.publisher;
        description = comic.description;
        language = comic.language;
        identifiers = comic.identifiers;
        coverBytes = comic.coverBytes;
      }

      const fileRecord = await place({
        title,
        author: authors[0],
        mediaType: inspected.mediaType,
      });

      const reg =
        lib.module === "comics"
          ? await registerComicFile(this.db, this.files, {
              userId: input.userId,
              format: inspected.format,
              file: fileRecord,
              metadata: {
                title,
                authors,
                creatorCredits: comicCreatorCredits,
                comicInfoJson,
                subjects,
                language,
                publisher,
                imprint: undefined,
                series,
                seriesNumber:
                  seriesNumber == null ? undefined : String(seriesNumber),
                issueSortKey: comicIssueSortKey,
                volume: comicVolume,
                description,
                identifiers,
                ageRating: comicAgeRating,
                pageHints: comicPageHints,
                tags: comicTags,
                storyArcs: comicStoryArcs,
              },
              pageCount:
                inspected.entries?.filter((entry) =>
                  /\.(png|jpe?g|webp|avif)$/i.test(entry.name),
                ).length ?? undefined,
              coverBytes,
              duplicateHandling: options.duplicateHandling,
            })
          : await registerBookFile(this.db, this.files, {
              userId: input.userId,
              libraryId: lib.id,
              module: lib.module as "books" | "ttrpg",
              format: inspected.format,
              file: fileRecord,
              metadata: {
                title,
                subtitle,
                description,
                authors,
                subjects,
                language,
                publisher,
                series,
                seriesNumber,
                identifiers,
              },
              coverBytes,
              duplicateHandling: options.duplicateHandling,
              ttrpgMetadata: options.ttrpgMetadata,
            });

      return {
        outcome: reg.decision === "duplicate" ? "duplicate" : "registered",
        workType: reg.workType,
        workId: reg.workId,
        representationId: reg.representationId,
        fileId: reg.fileId,
        title: reg.title,
      };
    }

    // Audiobooks / Music / Podcasts
    if (["audiobooks", "music", "podcasts"].includes(lib.module)) {
      const audioMod = lib.module as "audiobooks" | "music" | "podcasts";
      const inspected = await inspectAudio(
        activeFullPath,
        activeFilename,
        audioMod,
      );
      const extracted = await extractLocalAudio(
        activeFullPath,
        activeFilename,
        signal,
        audioMod,
      );
      let coverBytes: { buffer: Buffer; mediaType: string } | undefined;
      if (extracted.artwork.outcome === "completed") {
        try {
          coverBytes = {
            buffer: await readEmbeddedAudioArtworkBuffer(
              activeFullPath,
              extracted.artwork,
            ),
            mediaType: extracted.artwork.mediaType,
          };
        } catch {
          // Non-fatal
        }
      }

      if (audioMod === "audiobooks") {
        const abTitle =
          ("album" in extracted &&
            typeof extracted.album === "string" &&
            extracted.album) ||
          extracted.title;
        const fileRecord = await place({
          title: abTitle,
          author: extracted.authors[0],
          mediaType: inspected.mediaType,
        });
        const reg = await registerAudiobookFiles(this.db, this.files, {
          userId: input.userId,
          libraryId: lib.id,
          title: abTitle,
          description:
            "description" in extracted ? extracted.description : undefined,
          authors: extracted.authors,
          narrators: "narrators" in extracted ? extracted.narrators : [],
          subjects: extracted.subjects,
          asin: "asin" in extracted ? extracted.asin : undefined,
          tracks: [
            {
              file: fileRecord,
              sortOrder: 0,
              durationSeconds: extracted.durationSeconds,
              chapters: extracted.chapters,
            },
          ],
          coverBytes,
          duplicateHandling: options.duplicateHandling,
        });
        return {
          outcome: reg.decision === "duplicate" ? "duplicate" : "registered",
          workType: reg.workType,
          workId: reg.workId,
          representationId: reg.representationId,
          fileId: reg.fileIds[0],
          title: reg.title,
        };
      }

      if (audioMod === "music") {
        const albumTitle =
          ("album" in extracted &&
            typeof extracted.album === "string" &&
            extracted.album) ||
          extracted.title;
        const albumArtist =
          "albumArtist" in extracted &&
          typeof extracted.albumArtist === "string" &&
          extracted.albumArtist
            ? [extracted.albumArtist]
            : extracted.authors;
        const fileRecord = await place({
          title: extracted.title,
          artist: albumArtist[0],
          album: albumTitle,
          mediaType: inspected.mediaType,
        });
        const reg = await registerMusicAlbum(this.db, this.files, {
          userId: input.userId,
          libraryId: lib.id,
          albumTitle,
          albumArtists: albumArtist,
          releaseDate:
            "releaseDate" in extracted &&
            typeof extracted.releaseDate === "string"
              ? extracted.releaseDate
              : undefined,
          musicbrainzReleaseId:
            "musicbrainzReleaseId" in extracted &&
            typeof extracted.musicbrainzReleaseId === "string"
              ? extracted.musicbrainzReleaseId
              : undefined,
          genres: extracted.subjects,
          tracks: [
            {
              file: fileRecord,
              title: extracted.title,
              artists: extracted.authors,
              discNumber:
                "discNumber" in extracted ? extracted.discNumber : undefined,
              trackNumber:
                "trackNumber" in extracted ? extracted.trackNumber : undefined,
              durationSeconds: extracted.durationSeconds,
            },
          ],
          coverBytes,
          duplicateHandling: options.duplicateHandling,
        });
        return {
          outcome: reg.decision === "duplicate" ? "duplicate" : "registered",
          workType: reg.workType,
          workId: reg.workId,
          representationId: reg.representationIds[0],
          fileId: reg.fileIds[0],
          title: reg.title,
        };
      }

      // Local podcast episode
      const showTitle =
        "showTitle" in extracted && typeof extracted.showTitle === "string"
          ? extracted.showTitle
          : "";
      const fileRecord = await place({
        title: extracted.title,
        show: showTitle || undefined,
        mediaType: inspected.mediaType,
      });
      const reg = await registerLocalPodcastFile(this.db, this.files, {
        userId: input.userId,
        libraryId: lib.id,
        file: fileRecord,
        showTitle,
        title: extracted.title,
        authors: extracted.authors,
        description:
          "description" in extracted ? extracted.description : undefined,
        episodeNumber:
          "episodeNumber" in extracted ? extracted.episodeNumber : undefined,
        seasonNumber:
          "seasonNumber" in extracted ? extracted.seasonNumber : undefined,
        publishedAt:
          "publishedAt" in extracted ? extracted.publishedAt : undefined,
        durationSeconds: extracted.durationSeconds,
        coverBytes,
        duplicateHandling: options.duplicateHandling,
      });
      return {
        outcome: reg.decision === "duplicate" ? "duplicate" : "registered",
        workType: reg.workType,
        workId: reg.workId,
        representationId: reg.representationId,
        fileId: reg.fileId,
        title: reg.title,
      };
    }

    // Movies & TV — enrich with local NFO & sidecars (missing-only, never overrides user edits)
    const videoMod = lib.module as "movies" | "tv";
    const [extracted, sidecars] = await Promise.all([
      extractLocalVideo(activeFullPath, activeFilename, videoMod, signal),
      discoverLocalVideoSidecars(
        path.dirname(activeFullPath),
        activeFilename,
      ).catch(() => null),
    ]);
    const nfo = sidecars?.nfoPath
      ? await readAndParseNfoFile(sidecars.nfoPath).catch(() => null)
      : null;

    if ("identityUnavailable" in extracted && extracted.identityUnavailable) {
      throw new IdentityReviewError(
        "TV episode numbering could not be parsed from filename",
      );
    }
    const videoMeta = extracted as Exclude<
      typeof extracted,
      { identityUnavailable: boolean }
    >;

    const movieNfo = nfo?.kind === "movie" ? nfo : null;
    const episodeNfo = nfo?.kind === "episode" ? nfo : null;

    const resolvedTitle =
      (videoMod === "movies" ? movieNfo?.title : episodeNfo?.title) ??
      videoMeta.title;
    const resolvedReleaseDate =
      (videoMod === "movies"
        ? (movieNfo?.releaseDate ??
          (movieNfo?.year ? `${movieNfo.year}-01-01` : undefined))
        : undefined) ?? videoMeta.releaseDate;
    const resolvedDuration =
      (videoMod === "movies"
        ? movieNfo?.runtimeSeconds
        : episodeNfo?.runtimeSeconds) ?? videoMeta.durationSeconds;

    const fileRecord = await place({
      title: resolvedTitle,
      year: resolvedReleaseDate,
      show: videoMeta.showTitle,
      season: videoMeta.seasonNumber,
      mediaType: videoMeta.mediaType,
    });

    if (videoMod === "movies") {
      const reg = await registerMovieFile(this.db, {
        userId: input.userId,
        libraryId: lib.id,
        format: videoMeta.extension,
        file: fileRecord,
        title: resolvedTitle,
        releaseDate: resolvedReleaseDate,
        durationSeconds: resolvedDuration,
        duplicateHandling: options.duplicateHandling,
      });

      if (movieNfo && reg.decision !== "duplicate") {
        const existingMovie = await this.db.query.movies.findFirst({
          where: eq(schema.movies.id, reg.workId),
        });
        if (existingMovie) {
          await this.db
            .update(schema.movies)
            .set({
              tagline: existingMovie.tagline ?? movieNfo.tagline ?? null,
              originalTitle:
                existingMovie.originalTitle ?? movieNfo.originalTitle ?? null,
              description:
                existingMovie.description ?? movieNfo.description ?? null,
              contentRating:
                existingMovie.contentRating ?? movieNfo.contentRating ?? null,
              studio: existingMovie.studio ?? movieNfo.studio ?? null,
              updatedAt: new Date(),
            })
            .where(eq(schema.movies.id, reg.workId));
        }
        for (const genreName of movieNfo.genres) {
          await this.db
            .insert(schema.movieGenres)
            .values({ id: randomUUID(), movieId: reg.workId, name: genreName })
            .onConflictDoNothing();
        }
        for (const [idType, idVal] of Object.entries(movieNfo.externalIds)) {
          await this.db
            .insert(schema.creativeWorkIdentifiers)
            .values({
              id: randomUUID(),
              subjectType: "movie",
              subjectId: reg.workId,
              identifierType: idType,
              value: idVal,
              source: "local.nfo",
            })
            .onConflictDoNothing();
        }
      }

      return {
        outcome: reg.decision === "duplicate" ? "duplicate" : "registered",
        workType: reg.workType,
        workId: reg.workId,
        representationId: reg.representationId,
        fileId: reg.fileId,
        title: reg.title,
      };
    }

    const reg = await registerTvEpisodeFile(this.db, {
      userId: input.userId,
      libraryId: lib.id,
      format: videoMeta.extension,
      file: fileRecord,
      showTitle: episodeNfo?.showTitle ?? videoMeta.showTitle ?? "",
      seasonNumber: episodeNfo?.seasonNumber ?? videoMeta.seasonNumber ?? 1,
      episodeNumbers: videoMeta.episodeNumbers?.length
        ? videoMeta.episodeNumbers
        : episodeNfo?.episodeNumber != null
          ? [episodeNfo.episodeNumber]
          : [],
      title: resolvedTitle,
      durationSeconds: resolvedDuration,
      duplicateHandling: options.duplicateHandling,
    });
    if (episodeNfo && reg.decision !== "duplicate") {
      const existingEp = await this.db.query.tvEpisodes.findFirst({
        where: eq(schema.tvEpisodes.id, reg.workId),
      });
      if (existingEp) {
        await this.db
          .update(schema.tvEpisodes)
          .set({
            description:
              existingEp.description ?? episodeNfo.description ?? null,
            airDate: existingEp.airDate ?? episodeNfo.airDate ?? null,
            updatedAt: new Date(),
          })
          .where(eq(schema.tvEpisodes.id, reg.workId));
      }
    }
    return {
      outcome: reg.decision === "duplicate" ? "duplicate" : "registered",
      workType: reg.workType,
      workId: reg.workId,
      representationId: reg.representationId,
      fileId: reg.fileId,
      title: reg.title,
    };
  }

  /**
   * Bounded recursive directory discovery + concurrent lightweight registration.
   * Preserves multi-file album and audiobook folder ordering without persisted grouping tables.
   */
  async scanDirectory(input: ScanDirectoryInput): Promise<ScanDirectoryResult> {
    const signal = input.signal ?? new AbortController().signal;
    const lib = await this.resolveLibraryAndModule(input.libraryId);
    const adapter = this.files.getStorageService().get(input.storageLocationId);
    const baseRelative = input.relativePath
      ? normalizeRelativePath(input.relativePath)
      : "";
    const baseFull = await adapter.resolve(baseRelative);
    const maxFiles = input.maxFiles ?? DEFAULT_MAX_SCAN_FILES;
    const discovered: string[] = [];

    const walk = async (dirRel: string, depth: number): Promise<void> => {
      if (depth > MAX_SCAN_DEPTH || discovered.length >= maxFiles) return;
      signal.throwIfAborted();
      const dirFull = await adapter.resolve(dirRel);
      const entries = await fs.readdir(dirFull, { withFileTypes: true });
      entries.sort((a, b) => a.name.localeCompare(b.name));
      for (const entry of entries) {
        if (discovered.length >= maxFiles) break;
        if (
          entry.isSymbolicLink() ||
          INTAKE_STAGING_DIRECTORIES.includes(
            entry.name as (typeof INTAKE_STAGING_DIRECTORIES)[number],
          )
        ) {
          continue;
        }
        const rel = dirRel ? `${dirRel}/${entry.name}` : entry.name;
        if (entry.isDirectory()) {
          await walk(rel, depth + 1);
        } else if (entry.isFile()) {
          const cand = formatCandidate(entry.name);
          if (
            cand?.role === "transport" ||
            eligibleFormat(entry.name, lib.module)
          ) {
            discovered.push(rel);
          }
        }
      }
    };

    const stat = await fs.stat(baseFull);
    if (stat.isFile()) {
      if (baseRelative) discovered.push(baseRelative);
    } else {
      await walk(baseRelative, 0);
    }

    const items: RegisterFileResult[] = [];
    // Multi-file music/audiobook folders register sequentially per folder so
    // tracks/chapters attach deterministically to the same album/audiobook Work.
    const byFolder = new Map<string, string[]>();
    for (const rel of discovered) {
      const folder = path.posix.dirname(rel);
      const list = byFolder.get(folder) ?? [];
      list.push(rel);
      byFolder.set(folder, list);
    }

    const concurrency = Math.max(
      1,
      Math.min(input.concurrency ?? DEFAULT_CONCURRENCY, 8),
    );
    const groups = [...byFolder.values()];
    let cursor = 0;

    const worker = async () => {
      while (cursor < groups.length) {
        signal.throwIfAborted();
        const group = groups[cursor++]!;
        for (const rel of group) {
          const res = await this.registerFile({
            userId: input.userId,
            libraryId: input.libraryId,
            sourceKind: input.sourceKind ?? "scan",
            sourceStorageLocationId: input.storageLocationId,
            sourceRelativePath: rel,
            originalFilename: path.posix.basename(rel),
            presetId: input.presetId,
            options: input.options,
            recordActivity: input.recordActivity,
            signal,
          });
          items.push(res);
        }
      }
    };

    await Promise.all(
      Array.from(
        { length: Math.min(concurrency, Math.max(groups.length, 1)) },
        () => worker(),
      ),
    );

    const summary: ScanDirectoryResult = {
      discovered: discovered.length,
      registered: 0,
      duplicates: 0,
      skipped: 0,
      attention: 0,
      failed: 0,
      items,
    };
    for (const item of items) {
      if (item.outcome === "registered") summary.registered++;
      else if (item.outcome === "duplicate") summary.duplicates++;
      else if (item.outcome === "skipped") summary.skipped++;
      else if (item.outcome === "attention") summary.attention++;
      else summary.failed++;
    }
    return summary;
  }

  /** Register previously indexed `files` rows by ID through the same lightweight path. */
  async importIndexedFileIds(
    userId: string,
    libraryId: string,
    fileIds: string[],
    options?: Partial<IntakeOptions>,
  ): Promise<RegisterFileResult[]> {
    const roots = (
      await this.db.$client.query<{
        storage_location_id: string;
        relative_path: string;
      }>(
        `SELECT r.storage_location_id, r.relative_path
         FROM library_watch_roots r
         JOIN libraries l ON l.id = r.target_library_id
         JOIN storage_locations s ON s.id = r.storage_location_id
         WHERE r.owner_user_id = $1 AND r.target_library_id = $2
           AND r.enabled AND l.enabled AND s.processing_enabled`,
        [userId, libraryId],
      )
    ).rows;

    const resolvedFiles: Array<{
      id: string;
      storageLocationId: string;
      relativePath: string;
    }> = [];

    for (const fileId of fileIds) {
      const file = await this.files.getFile(fileId);
      const normFile = normalizeRelativePath(file.relativePath);
      const allowed = roots.some((root) => {
        if (root.storage_location_id !== file.storageLocationId) return false;
        const base = root.relative_path
          ? normalizeRelativePath(root.relative_path)
          : "";
        return !base || normFile === base || normFile.startsWith(`${base}/`);
      });
      if (!allowed) {
        throw new ValidationError(
          "Indexed file is outside authorized import sources for this library",
        );
      }
      resolvedFiles.push(file);
    }

    const results: RegisterFileResult[] = [];
    for (const file of resolvedFiles) {
      results.push(
        await this.registerFile({
          userId,
          libraryId,
          sourceKind: "indexed",
          sourceStorageLocationId: file.storageLocationId,
          sourceRelativePath: file.relativePath,
          originalFilename: path.posix.basename(file.relativePath),
          options,
        }),
      );
    }
    return results;
  }

  /** Clean up stale temp upload/placement artifacts on managed storage locations. */
  async cleanupStaleTemp(): Promise<number> {
    let removed = 0;
    const locations = await this.files.loadStorageLocations();
    for (const loc of locations) {
      if (loc.kind === "managed") {
        removed += await cleanupStaleTempFiles(loc.rootPath);
      }
    }
    return removed;
  }
}
