/**
 * FontRegistryService — font family and face registry.
 *
 * Manages font uploads, built-in registration, policy, listing,
 * serving, deletion, and contribution tracking.
 */

import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { eq, and, sql, ilike, or, inArray, isNull } from "drizzle-orm";
import type { Database } from "../../db/client.js";
import type { FileService } from "../files/service.js";
import type { AuditService } from "../audit/service.js";
import * as schema from "../../db/schema.js";
import { generateId } from "../../security/crypto.js";
import { isPathContainedInRoot } from "../../security/paths.js";
import { readFontPolicy, writeFontPolicy } from "./policy.js";
import { readBuiltinManifest } from "./builtins.js";
import { validateFontStructure } from "./validation/structural.js";
import { extractFontMetadata } from "./metadata-worker.js";
import type { FontMetadataResult } from "./metadata-worker.js";
import { slugifyTitle } from "../../../shared/media-identity.js";
import {
  fontPolicySchema,
  type FontPolicy,
  type FontPolicyUpdate,
  type FontFamilyResponse,
  type FontFaceResponse,
  type FontContributionResponse,
  type FontFamilyGroup,
  type FontUploadBatchResult,
  type FontUploadFileResult,
  type FontFormat,
} from "../../../shared/fonts.js";
import {
  AppError,
  NotFoundError,
  ForbiddenError,
  ConflictError,
  ValidationError,
  PathTraversalError,
} from "../../../shared/errors.js";

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface FontRegistryDeps {
  db: Database;
  files: FileService;
  /** Absolute path to the application assets directory. */
  assetsRoot: string;
  audit?: AuditService;
}

export interface ListFontsOptions {
  viewerUserId: string;
  includeDisabled?: boolean;
  /** When false, omit face payloads (default true). */
  includeFaces?: boolean;
  q?: string;
  cursor?: string;
  limit?: number;
}

export interface UploadBatchParams {
  actorUserId: string;
  kind: "administrator" | "user";
  files: Array<{ originalName: string; tempPath?: string; buffer?: Buffer }>;
}

export interface ServeFaceOptions {
  allowDisabled?: boolean;
}

export interface ServeBuiltinResult {
  path: string;
  mediaType: string;
  checksum: string;
  byteSize: number;
}

export interface UpdateFamilyParams {
  displayLabel?: string;
  status?: "active" | "disabled";
}

export interface AdminFontFamily extends FontFamilyResponse {
  contributions?: FontContributionResponse[];
  totalBytes?: number;
  preferenceCount?: number;
}

export interface FamilyImpact {
  applicationSettingsCount: number;
  readerPrefsCount: number;
  workPrefsCount: number;
  isDefaultApplicationFont: boolean;
}

// ---------------------------------------------------------------------------
// Service
// ---------------------------------------------------------------------------

/** Per-user upload lock to prevent concurrent uploads. */
const activeUploads = new Map<string, boolean>();

export class FontRegistryService {
  private readonly db: Database;
  private readonly files: FileService;
  private readonly assetsRoot: string;
  private readonly audit?: AuditService;

  constructor(deps: FontRegistryDeps) {
    this.db = deps.db;
    this.files = deps.files;
    this.assetsRoot = deps.assetsRoot;
    this.audit = deps.audit;
  }

  // -------------------------------------------------------------------------
  // Policy
  // -------------------------------------------------------------------------

  async getPolicy(): Promise<FontPolicy> {
    return readFontPolicy(this.db);
  }

  async updatePolicy(
    update: FontPolicyUpdate,
    actorUserId?: string,
    ip?: string,
  ): Promise<FontPolicy> {
    const current = await readFontPolicy(this.db);
    const merged = fontPolicySchema.parse({ ...current, ...update });
    const saved = await writeFontPolicy(this.db, merged);
    if (this.audit && actorUserId) {
      await this.audit.log(
        actorUserId,
        "fonts.policy.updated",
        { update },
        ip,
        "system_settings",
      );
    }
    return saved;
  }

  // -------------------------------------------------------------------------
  // Listing
  // -------------------------------------------------------------------------

  async listFonts(options: ListFontsOptions): Promise<FontFamilyResponse[]> {
    const {
      viewerUserId,
      includeDisabled,
      includeFaces = true,
      q,
      cursor,
      limit = 100,
    } = options;

    // Fetch viewer's contributions to determine "personal" group.
    const viewerContributions = await this.db
      .select({ faceId: schema.fontContributions.faceId })
      .from(schema.fontContributions)
      .where(eq(schema.fontContributions.contributorUserId, viewerUserId));
    const viewerFaceIds = new Set(viewerContributions.map((c) => c.faceId));

    // Build query conditions.
    const conditions = [];
    if (!includeDisabled) {
      conditions.push(eq(schema.fontFamilies.status, "active"));
    }
    if (q) {
      const pattern = `%${q}%`;
      conditions.push(
        or(
          ilike(schema.fontFamilies.displayLabel, pattern),
          ilike(schema.fontFamilies.internalName, pattern),
        ),
      );
    }
    if (cursor) {
      conditions.push(sql`${schema.fontFamilies.id}::text > ${cursor}`);
    }

    const whereClause = conditions.length > 0 ? and(...conditions) : undefined;

    const families = await this.db
      .select()
      .from(schema.fontFamilies)
      .where(whereClause)
      .orderBy(schema.fontFamilies.displayLabel)
      .limit(Math.min(limit, 200));

    // Load faces for all returned families (optional).
    const familyIds = families.map((f) => f.id);
    const faces =
      includeFaces && familyIds.length > 0
        ? await this.db
            .select()
            .from(schema.fontFaces)
            .innerJoin(
              schema.fontFiles,
              eq(schema.fontFaces.fontFileId, schema.fontFiles.id),
            )
            .where(inArray(schema.fontFaces.familyId, familyIds))
        : [];

    // Group faces by family.
    const facesByFamily = new Map<string, FontFaceResponse[]>();
    for (const row of faces) {
      const face = row.font_faces;
      const file = row.font_files;
      const faceResponse: FontFaceResponse = {
        id: face.id,
        familyId: face.familyId,
        fontFileId: face.fontFileId,
        weightMin: face.weightMin,
        weightMax: face.weightMax,
        style: face.style as "normal" | "italic" | "oblique",
        stretch: face.stretch,
        isVariable: face.isVariable,
        axes: face.axes as Record<string, unknown> | null,
        postscriptName: face.postscriptName,
        url: file.builtinAssetKey
          ? `/api/v1/fonts/builtin/${file.checksum}`
          : `/api/v1/fonts/faces/${face.id}`,
        format: file.format as FontFormat,
        checksum: file.checksum,
        byteSize: file.byteSize,
        createdAt: face.createdAt.toISOString(),
      };
      const list = facesByFamily.get(face.familyId) ?? [];
      list.push(faceResponse);
      facesByFamily.set(face.familyId, list);
    }

    // Determine group per family.
    return families.map((fam) => {
      const famFaces = facesByFamily.get(fam.id) ?? [];
      const faceIds = famFaces.map((f) => f.id);
      const contributedByViewer = faceIds.some((id) => viewerFaceIds.has(id));
      let group: FontFamilyGroup;
      if (fam.source === "built_in") {
        group = "built_in";
      } else if (contributedByViewer) {
        group = "personal";
      } else {
        group = "instance";
      }

      return {
        id: fam.id,
        slug: fam.slug,
        internalName: fam.internalName,
        displayLabel: fam.displayLabel,
        category: fam.category as FontFamilyResponse["category"],
        source: fam.source as FontFamilyResponse["source"],
        status: fam.status as FontFamilyResponse["status"],
        cssFamily: fam.cssFamily,
        group,
        createdAt: fam.createdAt.toISOString(),
        updatedAt: fam.updatedAt.toISOString(),
        faces: includeFaces ? famFaces : undefined,
        contributedByViewer,
      };
    });
  }

  // -------------------------------------------------------------------------
  // Admin listing
  // -------------------------------------------------------------------------

  async listAdminFonts(): Promise<AdminFontFamily[]> {
    const families = await this.db
      .select()
      .from(schema.fontFamilies)
      .orderBy(schema.fontFamilies.displayLabel);

    const familyIds = families.map((f) => f.id);
    if (familyIds.length === 0) return [];

    // Load faces + files.
    const facesRaw = await this.db
      .select()
      .from(schema.fontFaces)
      .innerJoin(
        schema.fontFiles,
        eq(schema.fontFaces.fontFileId, schema.fontFiles.id),
      )
      .where(inArray(schema.fontFaces.familyId, familyIds));

    const faceIds = facesRaw.map((r) => r.font_faces.id);

    // Load contributions.
    const contributions =
      faceIds.length > 0
        ? await this.db
            .select({
              id: schema.fontContributions.id,
              faceId: schema.fontContributions.faceId,
              contributorUserId: schema.fontContributions.contributorUserId,
              kind: schema.fontContributions.kind,
              batchId: schema.fontContributions.batchId,
              createdAt: schema.fontContributions.createdAt,
              displayName: schema.users.displayName,
            })
            .from(schema.fontContributions)
            .leftJoin(
              schema.users,
              eq(schema.fontContributions.contributorUserId, schema.users.id),
            )
            .where(inArray(schema.fontContributions.faceId, faceIds))
        : [];

    // Index contributions by faceId.
    const contribByFace = new Map<string, FontContributionResponse[]>();
    for (const c of contributions) {
      const resp: FontContributionResponse = {
        id: c.id,
        faceId: c.faceId,
        contributorUserId: c.contributorUserId,
        contributorLabel: c.displayName ?? "Deleted account",
        kind: c.kind as "administrator" | "user",
        batchId: c.batchId,
        createdAt: c.createdAt.toISOString(),
      };
      const list = contribByFace.get(c.faceId) ?? [];
      list.push(resp);
      contribByFace.set(c.faceId, list);
    }

    // Preference counts per family.
    const prefCounts = await this.prefCountsByFamily(familyIds);

    // Build response.
    return families.map((fam) => {
      const famFaces = facesRaw.filter((r) => r.font_faces.familyId === fam.id);
      const faceResponses: FontFaceResponse[] = famFaces.map((r) => ({
        id: r.font_faces.id,
        familyId: r.font_faces.familyId,
        fontFileId: r.font_faces.fontFileId,
        weightMin: r.font_faces.weightMin,
        weightMax: r.font_faces.weightMax,
        style: r.font_faces.style as "normal" | "italic" | "oblique",
        stretch: r.font_faces.stretch,
        isVariable: r.font_faces.isVariable,
        axes: r.font_faces.axes as Record<string, unknown> | null,
        postscriptName: r.font_faces.postscriptName,
        url: r.font_files.builtinAssetKey
          ? `/api/v1/fonts/builtin/${r.font_files.checksum}`
          : `/api/v1/fonts/faces/${r.font_faces.id}`,
        format: r.font_files.format as FontFormat,
        checksum: r.font_files.checksum,
        byteSize: r.font_files.byteSize,
        createdAt: r.font_faces.createdAt.toISOString(),
      }));
      const allContribs = famFaces.flatMap(
        (r) => contribByFace.get(r.font_faces.id) ?? [],
      );
      const totalBytes = famFaces.reduce(
        (sum, r) => sum + r.font_files.byteSize,
        0,
      );
      return {
        id: fam.id,
        slug: fam.slug,
        internalName: fam.internalName,
        displayLabel: fam.displayLabel,
        category: fam.category as FontFamilyResponse["category"],
        source: fam.source as FontFamilyResponse["source"],
        status: fam.status as FontFamilyResponse["status"],
        cssFamily: fam.cssFamily,
        group: (fam.source === "built_in"
          ? "built_in"
          : "instance") as FontFamilyGroup,
        createdAt: fam.createdAt.toISOString(),
        updatedAt: fam.updatedAt.toISOString(),
        faces: faceResponses,
        contributions: allContribs,
        totalBytes,
        preferenceCount: prefCounts.get(fam.id) ?? 0,
      };
    });
  }

  // -------------------------------------------------------------------------
  // Upload
  // -------------------------------------------------------------------------

  async uploadBatch(params: UploadBatchParams): Promise<FontUploadBatchResult> {
    const { actorUserId, kind, files: inputFiles } = params;

    // Per-user upload lock.
    if (activeUploads.get(actorUserId)) {
      throw new AppError(
        "UPLOAD_CONFLICT",
        "An upload is already in progress for this user",
        429,
      );
    }
    activeUploads.set(actorUserId, true);

    const tempPaths: string[] = [];
    const storedFileIds: string[] = [];
    const batchId = generateId();

    try {
      const policy = await readFontPolicy(this.db);

      // Policy: user uploads must be enabled for non-admin.
      if (kind === "user" && !policy.userUploadsEnabled) {
        throw new ForbiddenError("Font uploads are not enabled");
      }

      // Policy: batch size.
      if (inputFiles.length > policy.maxFilesPerUpload) {
        throw new ValidationError(
          `Maximum ${policy.maxFilesPerUpload} files per upload batch`,
        );
      }

      const results: FontUploadFileResult[] = [];

      for (const file of inputFiles) {
        let buffer: Buffer;
        if (file.buffer) {
          buffer = file.buffer;
        } else if (file.tempPath) {
          tempPaths.push(file.tempPath);
          buffer = await fs.readFile(file.tempPath);
        } else {
          results.push({
            originalName: file.originalName,
            code: "rejected",
            familyId: null,
            faceId: null,
            rejectionReason: "No file data provided",
          });
          continue;
        }

        // Policy: file size.
        if (buffer.length > policy.maxFileBytes) {
          results.push({
            originalName: file.originalName,
            code: "rejected",
            familyId: null,
            faceId: null,
            rejectionReason: `File exceeds maximum size of ${policy.maxFileBytes} bytes`,
          });
          continue;
        }

        // Structural validation.
        const validation = validateFontStructure(buffer, {
          maxFileBytes: policy.maxFileBytes,
        });
        if (!validation.ok) {
          results.push({
            originalName: file.originalName,
            code: "rejected",
            familyId: null,
            faceId: null,
            rejectionReason:
              validation.reason ?? "Structural validation failed",
          });
          continue;
        }

        const format = validation.format!;

        // SHA-256 checksum.
        const checksum = createHash("sha256").update(buffer).digest("hex");

        // Dedup: check if this checksum already exists.
        const existingFile = await this.db.query.fontFiles.findFirst({
          where: eq(schema.fontFiles.checksum, checksum),
        });

        if (existingFile) {
          // Find the face(s) using this file.
          const existingFaces = await this.db
            .select()
            .from(schema.fontFaces)
            .where(eq(schema.fontFaces.fontFileId, existingFile.id));

          if (existingFaces.length > 0) {
            // Add contribution to existing face(s).
            for (const face of existingFaces) {
              const existing = await this.db.query.fontContributions.findFirst({
                where: and(
                  eq(schema.fontContributions.faceId, face.id),
                  eq(schema.fontContributions.contributorUserId, actorUserId),
                ),
              });
              if (!existing) {
                await this.db.insert(schema.fontContributions).values({
                  id: generateId(),
                  faceId: face.id,
                  contributorUserId: actorUserId,
                  kind,
                  batchId,
                });
              }
            }
            results.push({
              originalName: file.originalName,
              code: "duplicate",
              familyId: existingFaces[0].familyId,
              faceId: existingFaces[0].id,
              rejectionReason: null,
            });
            continue;
          }
        }

        // Quota check with advisory lock.
        const quotaResult = await this.checkQuotas(
          actorUserId,
          buffer.length,
          policy,
        );
        if (!quotaResult.ok) {
          results.push({
            originalName: file.originalName,
            code: "quota_exceeded",
            familyId: null,
            faceId: null,
            rejectionReason: quotaResult.reason!,
          });
          continue;
        }

        // Extract metadata.
        let metadata: FontMetadataResult;
        try {
          metadata = await extractFontMetadata(buffer);
        } catch (err) {
          results.push({
            originalName: file.originalName,
            code: "rejected",
            familyId: null,
            faceId: null,
            rejectionReason:
              err instanceof Error
                ? `Metadata extraction failed: ${err.message}`
                : "Metadata extraction failed",
          });
          continue;
        }

        // Store file via FileService.
        const storageLocationId =
          await this.files.getManagedStorageLocationId();
        if (!storageLocationId) {
          throw new AppError(
            "STORAGE_NOT_CONFIGURED",
            "No managed storage is configured for font files",
            503,
          );
        }

        const ext = format === "otf" ? "otf" : format;
        const relativePath = `fonts/${checksum}.${ext}`;
        const mediaType = formatToMediaType(format);

        const fileId = await this.files.storeDerivedFile({
          storageLocationId,
          relativePath,
          data: buffer,
          mediaType,
        });
        storedFileIds.push(fileId);

        // Insert font_files record.
        const fontFileId = generateId();
        await this.db.insert(schema.fontFiles).values({
          id: fontFileId,
          checksum,
          fileId,
          format,
          byteSize: buffer.length,
          metadata: metadata as unknown as Record<string, unknown>,
        });

        // Create new family for this batch — NEVER merge into existing.
        const familyName = metadata.familyName || "Unknown";
        const displayLabel = await this.disambiguateDisplayLabel(familyName);
        const familySlug = await this.uniqueSlug(familyName);
        const cssFamily = await this.uniqueCssFamily(familyName);
        const familyId = generateId();

        await this.db.insert(schema.fontFamilies).values({
          id: familyId,
          slug: familySlug,
          internalName: familyName,
          displayLabel,
          category: "other",
          source: "uploaded",
          status: "active",
          cssFamily,
        });

        // Insert face.
        const faceId = generateId();
        await this.db.insert(schema.fontFaces).values({
          id: faceId,
          familyId,
          fontFileId,
          weightMin: metadata.weightMin,
          weightMax: metadata.weightMax,
          style: metadata.style,
          stretch: metadata.stretch,
          isVariable: metadata.isVariable,
          axes: metadata.axes as Record<string, unknown> | undefined,
          postscriptName: metadata.postscriptName,
        });

        // Insert contribution.
        await this.db.insert(schema.fontContributions).values({
          id: generateId(),
          faceId,
          contributorUserId: actorUserId,
          kind,
          batchId,
        });

        results.push({
          originalName: file.originalName,
          code: "added",
          familyId,
          faceId,
          rejectionReason: null,
        });
      }

      return { batchId, results };
    } catch (err) {
      // Cleanup stored files on failure.
      for (const fid of storedFileIds) {
        try {
          await this.files.deleteFile(fid);
        } catch {
          // best-effort cleanup
        }
      }
      throw err;
    } finally {
      activeUploads.delete(actorUserId);
      // Cleanup temp files.
      for (const tp of tempPaths) {
        fs.unlink(tp).catch(() => {});
      }
    }
  }

  // -------------------------------------------------------------------------
  // Serving
  // -------------------------------------------------------------------------

  async serveBuiltin(checksum: string): Promise<ServeBuiltinResult> {
    // Look up font_files by checksum where builtinAssetKey is set.
    const fontFile = await this.db.query.fontFiles.findFirst({
      where: and(
        eq(schema.fontFiles.checksum, checksum),
        sql`${schema.fontFiles.builtinAssetKey} IS NOT NULL`,
      ),
    });
    if (!fontFile || !fontFile.builtinAssetKey) {
      throw new NotFoundError("Built-in font not found");
    }

    const fontsRoot = path.resolve(this.assetsRoot, "fonts");
    const resolved = path.resolve(fontsRoot, fontFile.builtinAssetKey);
    if (!isPathContainedInRoot(fontsRoot, resolved)) {
      throw new PathTraversalError("Font asset path escapes fonts root");
    }

    return {
      path: resolved,
      mediaType: formatToMediaType(fontFile.format as FontFormat),
      checksum: fontFile.checksum,
      byteSize: fontFile.byteSize,
    };
  }

  async serveFace(
    faceId: string,
    options?: ServeFaceOptions,
  ): Promise<
    | {
        kind: "builtin";
        path: string;
        mediaType: string;
        checksum: string;
        byteSize: number;
      }
    | {
        kind: "uploaded";
        fileId: string;
        mediaType: string;
        checksum: string;
        byteSize: number;
      }
  > {
    const face = await this.db.query.fontFaces.findFirst({
      where: eq(schema.fontFaces.id, faceId),
    });
    if (!face) throw new NotFoundError("Font face not found");

    // Check family status.
    const family = await this.db.query.fontFamilies.findFirst({
      where: eq(schema.fontFamilies.id, face.familyId),
    });
    if (!family) throw new NotFoundError("Font family not found");
    if (family.status === "disabled" && !options?.allowDisabled) {
      throw new NotFoundError("Font face not found");
    }

    const fontFile = await this.db.query.fontFiles.findFirst({
      where: eq(schema.fontFiles.id, face.fontFileId),
    });
    if (!fontFile) throw new NotFoundError("Font file not found");

    if (fontFile.builtinAssetKey) {
      const result = await this.serveBuiltin(fontFile.checksum);
      return { kind: "builtin", ...result };
    }

    if (!fontFile.fileId) {
      throw new AppError(
        "FONT_FILE_MISSING",
        "Font file storage record is missing",
        500,
      );
    }

    return {
      kind: "uploaded",
      fileId: fontFile.fileId,
      mediaType: formatToMediaType(fontFile.format as FontFormat),
      checksum: fontFile.checksum,
      byteSize: fontFile.byteSize,
    };
  }

  // -------------------------------------------------------------------------
  // Built-in registration
  // -------------------------------------------------------------------------

  async ensureBuiltins(): Promise<void> {
    const manifest = await readBuiltinManifest(this.assetsRoot);
    if (manifest.families.length === 0) return;

    const batchId = generateId();

    for (const entry of manifest.families) {
      // Upsert family.
      const existing = await this.db.query.fontFamilies.findFirst({
        where: eq(schema.fontFamilies.slug, entry.slug),
      });

      let familyId: string;
      if (existing) {
        familyId = existing.id;
        // Don't overwrite displayLabel if admin has customized it.
      } else {
        familyId = generateId();
        await this.db.insert(schema.fontFamilies).values({
          id: familyId,
          slug: entry.slug,
          internalName: entry.internalName,
          displayLabel: entry.displayLabel,
          category: entry.category,
          source: "built_in",
          status: "active",
          cssFamily: entry.cssFamily,
        });
      }

      // Process each face.
      for (const faceEntry of entry.faces) {
        const assetPath = path.resolve(
          this.assetsRoot,
          "fonts",
          faceEntry.assetKey,
        );

        let checksum: string;
        let byteSize: number;
        try {
          const data = await fs.readFile(assetPath);
          checksum = createHash("sha256").update(data).digest("hex");
          byteSize = data.length;
        } catch {
          // Asset file missing — skip this face.
          continue;
        }

        // Upsert font_files.
        const existingFile = await this.db.query.fontFiles.findFirst({
          where: eq(schema.fontFiles.checksum, checksum),
        });

        let fontFileId: string;
        if (existingFile) {
          fontFileId = existingFile.id;
          // Update builtinAssetKey if changed.
          if (existingFile.builtinAssetKey !== faceEntry.assetKey) {
            await this.db
              .update(schema.fontFiles)
              .set({ builtinAssetKey: faceEntry.assetKey })
              .where(eq(schema.fontFiles.id, existingFile.id));
          }
        } else {
          fontFileId = generateId();
          await this.db.insert(schema.fontFiles).values({
            id: fontFileId,
            checksum,
            builtinAssetKey: faceEntry.assetKey,
            format: faceEntry.format,
            byteSize,
          });
        }

        // Upsert face — match on family + weight + style.
        const existingFace = await this.db.query.fontFaces.findFirst({
          where: and(
            eq(schema.fontFaces.familyId, familyId),
            eq(schema.fontFaces.weightMin, faceEntry.weightMin),
            eq(schema.fontFaces.weightMax, faceEntry.weightMax),
            eq(schema.fontFaces.style, faceEntry.style),
          ),
        });

        let faceId: string;
        if (existingFace) {
          faceId = existingFace.id;
          // Update file reference if checksum changed.
          if (existingFace.fontFileId !== fontFileId) {
            await this.db
              .update(schema.fontFaces)
              .set({ fontFileId })
              .where(eq(schema.fontFaces.id, existingFace.id));
          }
        } else {
          faceId = generateId();
          await this.db.insert(schema.fontFaces).values({
            id: faceId,
            familyId,
            fontFileId,
            weightMin: faceEntry.weightMin,
            weightMax: faceEntry.weightMax,
            style: faceEntry.style,
            stretch: faceEntry.stretch,
            isVariable: faceEntry.isVariable,
          });
        }

        // Ensure contribution exists.
        const existingContrib = await this.db.query.fontContributions.findFirst(
          {
            where: and(
              eq(schema.fontContributions.faceId, faceId),
              eq(schema.fontContributions.kind, "administrator"),
              isNull(schema.fontContributions.contributorUserId),
            ),
          },
        );
        if (!existingContrib) {
          await this.db.insert(schema.fontContributions).values({
            id: generateId(),
            faceId,
            contributorUserId: null,
            kind: "administrator",
            batchId,
          });
        }
      }
    }
  }

  // -------------------------------------------------------------------------
  // Family impact
  // -------------------------------------------------------------------------

  async getFamilyImpact(familyId: string): Promise<FamilyImpact> {
    const family = await this.db.query.fontFamilies.findFirst({
      where: eq(schema.fontFamilies.id, familyId),
    });
    if (!family) throw new NotFoundError("Font family not found");

    // Count: applicationFontFamilyId in settings_json.
    const appSettingsResult = await this.db.$client.query(
      `SELECT count(*)::int AS cnt FROM user_preferences WHERE settings_json->>'applicationFontFamilyId' = $1`,
      [familyId],
    );
    const applicationSettingsCount = appSettingsResult.rows[0]?.cnt ?? 0;

    // Count: reader prefs typography->>'fontFamilyId'.
    const readerPrefsResult = await this.db.$client.query(
      `SELECT count(*)::int AS cnt FROM user_reader_preferences WHERE typography->>'fontFamilyId' = $1`,
      [familyId],
    );
    const readerPrefsCount = readerPrefsResult.rows[0]?.cnt ?? 0;

    // Count: work prefs preferences->>'fontFamilyId'.
    const workPrefsResult = await this.db.$client.query(
      `SELECT count(*)::int AS cnt FROM user_work_reader_preferences WHERE preferences->>'fontFamilyId' = $1`,
      [familyId],
    );
    const workPrefsCount = workPrefsResult.rows[0]?.cnt ?? 0;

    // Check if default application font.
    const policy = await readFontPolicy(this.db);
    const isDefaultApplicationFont =
      policy.defaultApplicationFontFamilyId === familyId;

    return {
      applicationSettingsCount,
      readerPrefsCount,
      workPrefsCount,
      isDefaultApplicationFont,
    };
  }

  // -------------------------------------------------------------------------
  // Family management
  // -------------------------------------------------------------------------

  async updateFamily(
    familyId: string,
    update: UpdateFamilyParams,
    actorUserId?: string,
    ip?: string,
  ): Promise<FontFamilyResponse> {
    const family = await this.db.query.fontFamilies.findFirst({
      where: eq(schema.fontFamilies.id, familyId),
    });
    if (!family) throw new NotFoundError("Font family not found");

    // Protect built-ins from removal/delete — allow disable and rename.
    const changes: Record<string, unknown> = {};
    if (update.displayLabel !== undefined) {
      changes.displayLabel = update.displayLabel;
    }
    if (update.status !== undefined) {
      changes.status = update.status;
    }

    if (Object.keys(changes).length > 0) {
      changes.updatedAt = new Date();
      await this.db
        .update(schema.fontFamilies)
        .set(changes)
        .where(eq(schema.fontFamilies.id, familyId));
    }

    if (this.audit && actorUserId) {
      await this.audit.log(
        actorUserId,
        "fonts.family.updated",
        { familyId, changes: update },
        ip,
        "font_families",
        familyId,
      );
    }

    const updated = await this.db.query.fontFamilies.findFirst({
      where: eq(schema.fontFamilies.id, familyId),
    });
    return this.toFamilyResponse(updated!);
  }

  async deleteFamily(
    familyId: string,
    actorUserId?: string,
    ip?: string,
  ): Promise<void> {
    const family = await this.db.query.fontFamilies.findFirst({
      where: eq(schema.fontFamilies.id, familyId),
    });
    if (!family) throw new NotFoundError("Font family not found");

    if (family.source === "built_in") {
      throw new ForbiddenError(
        "Built-in fonts cannot be deleted. Disable them instead.",
      );
    }

    // Clear preference references then delete.
    // Use raw SQL for JSONB updates that drizzle doesn't express natively.
    await this.db.execute(
      sql`UPDATE user_preferences SET settings_json = settings_json - 'applicationFontFamilyId' WHERE settings_json->>'applicationFontFamilyId' = ${familyId}`,
    );
    await this.db.execute(
      sql`UPDATE user_reader_preferences SET typography = jsonb_set(jsonb_set(typography, '{fontFamilyId}', 'null'::jsonb), '{fontMode}', '"default"'::jsonb) WHERE typography->>'fontFamilyId' = ${familyId}`,
    );
    await this.db.execute(
      sql`UPDATE user_work_reader_preferences SET preferences = jsonb_set(jsonb_set(preferences, '{fontFamilyId}', 'null'::jsonb), '{fontMode}', '"default"'::jsonb) WHERE preferences->>'fontFamilyId' = ${familyId}`,
    );

    // Clear default application font in policy if it references this family.
    const policy = await readFontPolicy(this.db);
    if (policy.defaultApplicationFontFamilyId === familyId) {
      await writeFontPolicy(this.db, {
        ...policy,
        defaultApplicationFontFamilyId: null,
      });
    }

    // Get faces to find font_files.
    const faces = await this.db
      .select()
      .from(schema.fontFaces)
      .where(eq(schema.fontFaces.familyId, familyId));

    const fontFileIds = [...new Set(faces.map((f) => f.fontFileId))];

    // Delete family (cascades to faces and contributions).
    await this.db
      .delete(schema.fontFamilies)
      .where(eq(schema.fontFamilies.id, familyId));

    // Remove font_files that have no remaining faces.
    for (const ffId of fontFileIds) {
      const remaining = await this.db
        .select({ id: schema.fontFaces.id })
        .from(schema.fontFaces)
        .where(eq(schema.fontFaces.fontFileId, ffId))
        .limit(1);
      if (remaining.length === 0) {
        const ff = await this.db.query.fontFiles.findFirst({
          where: eq(schema.fontFiles.id, ffId),
        });
        if (ff?.fileId) {
          try {
            await this.files.deleteFile(ff.fileId);
          } catch {
            // best-effort
          }
        }
        await this.db
          .delete(schema.fontFiles)
          .where(eq(schema.fontFiles.id, ffId));
      }
    }

    if (this.audit && actorUserId) {
      await this.audit.log(
        actorUserId,
        "fonts.family.deleted",
        { familyId, slug: family.slug },
        ip,
        "font_families",
        familyId,
      );
    }
  }

  async deleteFace(
    faceId: string,
    actorUserId?: string,
    ip?: string,
  ): Promise<void> {
    const face = await this.db.query.fontFaces.findFirst({
      where: eq(schema.fontFaces.id, faceId),
    });
    if (!face) throw new NotFoundError("Font face not found");

    const family = await this.db.query.fontFamilies.findFirst({
      where: eq(schema.fontFamilies.id, face.familyId),
    });
    if (family?.source === "built_in") {
      throw new ForbiddenError("Built-in font faces cannot be deleted");
    }

    const fontFileId = face.fontFileId;

    // Delete the face (cascades contributions).
    await this.db
      .delete(schema.fontFaces)
      .where(eq(schema.fontFaces.id, faceId));

    // Check if font file is now orphaned.
    const remaining = await this.db
      .select({ id: schema.fontFaces.id })
      .from(schema.fontFaces)
      .where(eq(schema.fontFaces.fontFileId, fontFileId))
      .limit(1);
    if (remaining.length === 0) {
      const ff = await this.db.query.fontFiles.findFirst({
        where: eq(schema.fontFiles.id, fontFileId),
      });
      if (ff?.fileId) {
        try {
          await this.files.deleteFile(ff.fileId);
        } catch {
          // best-effort
        }
      }
      await this.db
        .delete(schema.fontFiles)
        .where(eq(schema.fontFiles.id, fontFileId));
    }

    // If family has no remaining faces, delete it too.
    const remainingFaces = await this.db
      .select({ id: schema.fontFaces.id })
      .from(schema.fontFaces)
      .where(eq(schema.fontFaces.familyId, face.familyId))
      .limit(1);
    if (remainingFaces.length === 0) {
      await this.db
        .delete(schema.fontFamilies)
        .where(eq(schema.fontFamilies.id, face.familyId));
    }

    if (this.audit && actorUserId) {
      await this.audit.log(
        actorUserId,
        "fonts.face.deleted",
        { faceId, familyId: face.familyId },
        ip,
        "font_faces",
        faceId,
      );
    }
  }

  // -------------------------------------------------------------------------
  // User contributions
  // -------------------------------------------------------------------------

  async listMyContributions(
    userId: string,
  ): Promise<FontContributionResponse[]> {
    const rows = await this.db
      .select({
        id: schema.fontContributions.id,
        faceId: schema.fontContributions.faceId,
        contributorUserId: schema.fontContributions.contributorUserId,
        kind: schema.fontContributions.kind,
        batchId: schema.fontContributions.batchId,
        createdAt: schema.fontContributions.createdAt,
        displayName: schema.users.displayName,
      })
      .from(schema.fontContributions)
      .leftJoin(
        schema.users,
        eq(schema.fontContributions.contributorUserId, schema.users.id),
      )
      .where(eq(schema.fontContributions.contributorUserId, userId));

    return rows.map((r) => ({
      id: r.id,
      faceId: r.faceId,
      contributorUserId: r.contributorUserId,
      contributorLabel: r.displayName ?? "Deleted account",
      kind: r.kind as "administrator" | "user",
      batchId: r.batchId,
      createdAt: r.createdAt.toISOString(),
    }));
  }

  async removeMyContribution(
    userId: string,
    contributionId: string,
  ): Promise<void> {
    const contribution = await this.db.query.fontContributions.findFirst({
      where: and(
        eq(schema.fontContributions.id, contributionId),
        eq(schema.fontContributions.contributorUserId, userId),
      ),
    });
    if (!contribution) {
      throw new NotFoundError("Contribution not found");
    }

    // Check if other contributions exist for the same face.
    const otherContribs = await this.db
      .select({ id: schema.fontContributions.id })
      .from(schema.fontContributions)
      .where(
        and(
          eq(schema.fontContributions.faceId, contribution.faceId),
          sql`${schema.fontContributions.id} != ${contributionId}`,
        ),
      );

    if (otherContribs.length > 0) {
      // Other contributors exist — just remove mine.
      await this.db
        .delete(schema.fontContributions)
        .where(eq(schema.fontContributions.id, contributionId));
      return;
    }

    // Sole contribution — check if OTHER users' preferences reference this font.
    const face = await this.db.query.fontFaces.findFirst({
      where: eq(schema.fontFaces.id, contribution.faceId),
    });
    if (!face) {
      await this.db
        .delete(schema.fontContributions)
        .where(eq(schema.fontContributions.id, contributionId));
      return;
    }

    const familyId = face.familyId;
    const family = await this.db.query.fontFamilies.findFirst({
      where: eq(schema.fontFamilies.id, familyId),
    });

    // Check for other users' preferences.
    const otherPrefs = await this.db.$client.query(
      `SELECT 1 FROM user_preferences WHERE settings_json->>'applicationFontFamilyId' = $1 AND user_id != $2 LIMIT 1`,
      [familyId, userId],
    );
    const otherReaderPrefs = await this.db.$client.query(
      `SELECT 1 FROM user_reader_preferences WHERE typography->>'fontFamilyId' = $1 AND user_id != $2 LIMIT 1`,
      [familyId, userId],
    );
    const otherWorkPrefs = await this.db.$client.query(
      `SELECT 1 FROM user_work_reader_preferences WHERE preferences->>'fontFamilyId' = $1 AND user_id != $2 LIMIT 1`,
      [familyId, userId],
    );

    if (
      otherPrefs.rows.length > 0 ||
      otherReaderPrefs.rows.length > 0 ||
      otherWorkPrefs.rows.length > 0
    ) {
      throw new ConflictError(
        "Cannot remove contribution: other users have preferences referencing this font",
      );
    }

    // Clear MY preference references.
    await this.db.$client.query(
      `UPDATE user_preferences SET settings_json = settings_json - 'applicationFontFamilyId' WHERE settings_json->>'applicationFontFamilyId' = $1 AND user_id = $2`,
      [familyId, userId],
    );
    await this.db.$client.query(
      `UPDATE user_reader_preferences SET typography = jsonb_set(jsonb_set(typography, '{fontFamilyId}', 'null'::jsonb), '{fontMode}', '"default"'::jsonb) WHERE typography->>'fontFamilyId' = $1 AND user_id = $2`,
      [familyId, userId],
    );
    await this.db.$client.query(
      `UPDATE user_work_reader_preferences SET preferences = jsonb_set(jsonb_set(preferences, '{fontFamilyId}', 'null'::jsonb), '{fontMode}', '"default"'::jsonb) WHERE preferences->>'fontFamilyId' = $1 AND user_id = $2`,
      [familyId, userId],
    );

    // Delete face/family if uploaded (not built-in).
    if (family && family.source !== "built_in") {
      await this.deleteFace(face.id);
    } else {
      await this.db
        .delete(schema.fontContributions)
        .where(eq(schema.fontContributions.id, contributionId));
    }
  }

  // -------------------------------------------------------------------------
  // Helpers
  // -------------------------------------------------------------------------

  private async checkQuotas(
    userId: string,
    addedBytes: number,
    policy: FontPolicy,
  ): Promise<{ ok: boolean; reason?: string }> {
    // Use advisory lock to prevent races.
    await this.db.$client.query(
      `SELECT pg_advisory_xact_lock(hashtext('font_quota'))`,
    );

    // Instance total (exclude built-ins).
    const instanceResult = await this.db.$client.query(
      `SELECT coalesce(sum(ff.byte_size),0)::bigint AS total FROM font_files ff WHERE ff.builtin_asset_key IS NULL`,
    );
    const instanceTotal = Number(instanceResult.rows[0]?.total ?? 0);
    if (instanceTotal + addedBytes > policy.instanceBytes) {
      return {
        ok: false,
        reason: `Instance font storage quota exceeded (${instanceTotal} + ${addedBytes} > ${policy.instanceBytes})`,
      };
    }

    // Per-user total.
    const userResult = await this.db.$client.query(
      `SELECT coalesce(sum(ff.byte_size),0)::bigint AS total
       FROM font_files ff
       JOIN font_faces fa ON fa.font_file_id = ff.id
       JOIN font_contributions fc ON fc.face_id = fa.id
       WHERE fc.contributor_user_id = $1 AND ff.builtin_asset_key IS NULL`,
      [userId],
    );
    const userTotal = Number(userResult.rows[0]?.total ?? 0);
    if (userTotal + addedBytes > policy.perUserBytes) {
      return {
        ok: false,
        reason: `Per-user font storage quota exceeded (${userTotal} + ${addedBytes} > ${policy.perUserBytes})`,
      };
    }

    return { ok: true };
  }

  private async disambiguateDisplayLabel(name: string): Promise<string> {
    const existing = await this.db.query.fontFamilies.findFirst({
      where: eq(schema.fontFamilies.displayLabel, name),
    });
    if (!existing) return name;
    return `${name} (upload)`;
  }

  private async uniqueSlug(name: string): Promise<string> {
    const base = slugifyTitle(name) ?? `font-${Date.now()}`;
    let candidate = base;
    let n = 2;
    for (;;) {
      const existing = await this.db.query.fontFamilies.findFirst({
        where: eq(schema.fontFamilies.slug, candidate),
      });
      if (!existing) return candidate;
      candidate = `${base}-${n++}`;
      if (n > 100) return `${base}-${generateId().slice(0, 8)}`;
    }
  }

  private async uniqueCssFamily(name: string): Promise<string> {
    let candidate = name;
    let n = 2;
    for (;;) {
      const existing = await this.db.query.fontFamilies.findFirst({
        where: eq(schema.fontFamilies.cssFamily, candidate),
      });
      if (!existing) return candidate;
      candidate = `${name} ${n++}`;
      if (n > 100) return `${name} ${generateId().slice(0, 8)}`;
    }
  }

  private async prefCountsByFamily(
    familyIds: string[],
  ): Promise<Map<string, number>> {
    const result = new Map<string, number>();
    if (familyIds.length === 0) return result;

    for (const fid of familyIds) {
      const r1 = await this.db.$client.query(
        `SELECT count(*)::int AS cnt FROM user_preferences WHERE settings_json->>'applicationFontFamilyId' = $1`,
        [fid],
      );
      const r2 = await this.db.$client.query(
        `SELECT count(*)::int AS cnt FROM user_reader_preferences WHERE typography->>'fontFamilyId' = $1`,
        [fid],
      );
      const r3 = await this.db.$client.query(
        `SELECT count(*)::int AS cnt FROM user_work_reader_preferences WHERE preferences->>'fontFamilyId' = $1`,
        [fid],
      );
      result.set(
        fid,
        (r1.rows[0]?.cnt ?? 0) +
          (r2.rows[0]?.cnt ?? 0) +
          (r3.rows[0]?.cnt ?? 0),
      );
    }
    return result;
  }

  private toFamilyResponse(fam: schema.FontFamily): FontFamilyResponse {
    return {
      id: fam.id,
      slug: fam.slug,
      internalName: fam.internalName,
      displayLabel: fam.displayLabel,
      category: fam.category as FontFamilyResponse["category"],
      source: fam.source as FontFamilyResponse["source"],
      status: fam.status as FontFamilyResponse["status"],
      cssFamily: fam.cssFamily,
      group: (fam.source === "built_in"
        ? "built_in"
        : "instance") as FontFamilyGroup,
      createdAt: fam.createdAt.toISOString(),
      updatedAt: fam.updatedAt.toISOString(),
    };
  }
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function formatToMediaType(format: FontFormat): string {
  switch (format) {
    case "woff2":
      return "font/woff2";
    case "woff":
      return "font/woff";
    case "ttf":
      return "font/ttf";
    case "otf":
      return "font/otf";
    default:
      return "application/octet-stream";
  }
}
