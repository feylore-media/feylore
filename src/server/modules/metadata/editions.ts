import { and, asc, eq, inArray } from "drizzle-orm";
import type { Database } from "../../db/client.js";
import * as schema from "../../db/schema.js";
import { generateId } from "../../security/crypto.js";
import { NotFoundError, ValidationError } from "../../../shared/errors.js";

export type FieldResolutionSource = "explicit" | "inherited" | "missing";

export interface ResolvedEditionField<T = string | number | null> {
  value: T | null;
  source: FieldResolutionSource;
  inheritedFrom?: "expression" | "work";
}

export interface EditionIdentifierDto {
  id?: string;
  type: string;
  value: string;
  source: string;
}

export interface EditionContributorDto {
  name: string;
  role: string;
  peopleId: string | null;
  peopleSlug: string | null;
  source: "explicit" | "inherited";
}

export interface ResolvedEditionDetail {
  id: string;
  expressionId: string;
  expressionLabel: string | null;
  label: string | null;
  externalIdType: string | null;
  externalId: string | null;
  coverFileId: string | null;
  resolvedCoverFileId: string | null;
  coverSource: FieldResolutionSource;
  createdAt: string;
  /** Explicit & inherited bibliographic fields; edition IDs and technical facts are NEVER inherited. */
  bibliographic: {
    title: ResolvedEditionField<string>;
    subtitle: ResolvedEditionField<string>;
    publisher: ResolvedEditionField<string>;
    publicationDate: ResolvedEditionField<string>;
    language: ResolvedEditionField<string>;
    editionStatement: ResolvedEditionField<string>;
    physicalFormat: ResolvedEditionField<string>;
    pageCount: ResolvedEditionField<number>;
  };
  identifiers: EditionIdentifierDto[];
  contributors: EditionContributorDto[];
  narrators: EditionContributorDto[];
}

export interface WorkBibliographicFallback {
  title: string;
  subtitle: string | null;
  coverFileId: string | null;
  language: string | null;
  contributors: Array<{
    name: string;
    role: string;
    peopleId: string | null;
    peopleSlug: string | null;
  }>;
}

export interface EditionPatchInput {
  label?: string | null;
  title?: string | null;
  subtitle?: string | null;
  publisher?: string | null;
  publicationDate?: string | null;
  language?: string | null;
  editionStatement?: string | null;
  physicalFormat?: string | null;
  pageCount?: number | null;
  coverFileId?: string | null;
  identifiers?: Array<{ type: string; value: string }>;
  contributors?: Array<{
    name: string;
    role: string;
    peopleId?: string | null;
  }>;
}

const EDITION_SCALAR_FIELDS = [
  "title",
  "subtitle",
  "publisher",
  "publicationDate",
  "language",
  "editionStatement",
  "physicalFormat",
  "pageCount",
] as const;

type EditionScalarField = (typeof EDITION_SCALAR_FIELDS)[number];

/**
 * Shared edition (Manifestation / Expression) metadata service.
 * Reuses shared metadata_records, field_overrides, metadata_field_provenance,
 * creative_work_identifiers, person_credits, and files rather than creating a
 * parallel Books-only metadata architecture.
 */
export class SharedEditionMetadataService {
  constructor(private readonly db: Database) {}

  async resolveEditionsForWork(
    workType: string,
    workId: string,
    workFallback: WorkBibliographicFallback,
  ): Promise<{
    expressions: Array<{ id: string; label: string | null; createdAt: string }>;
    editions: ResolvedEditionDetail[];
  }> {
    const expressions = await this.db
      .select()
      .from(schema.creativeWorkExpressions)
      .where(
        and(
          eq(schema.creativeWorkExpressions.workType, workType),
          eq(schema.creativeWorkExpressions.workId, workId),
        ),
      )
      .orderBy(asc(schema.creativeWorkExpressions.createdAt));

    if (expressions.length === 0) {
      return { expressions: [], editions: [] };
    }

    const expressionIds = expressions.map((e) => e.id);
    const exprMap = new Map(expressions.map((e) => [e.id, e]));

    const manifestations = await this.db
      .select()
      .from(schema.creativeWorkManifestations)
      .where(
        inArray(schema.creativeWorkManifestations.expressionId, expressionIds),
      )
      .orderBy(asc(schema.creativeWorkManifestations.createdAt));

    if (manifestations.length === 0) {
      return {
        expressions: expressions.map((e) => ({
          id: e.id,
          label: e.label,
          createdAt: e.createdAt.toISOString(),
        })),
        editions: [],
      };
    }

    const manifestationIds = manifestations.map((m) => m.id);

    // Batched reads across shared metadata, override, identifier, and credit tables
    const [
      manifOverrides,
      exprOverrides,
      manifRecords,
      exprRecords,
      identifierRows,
      creditRows,
    ] = await Promise.all([
      this.db
        .select()
        .from(schema.fieldOverrides)
        .where(
          and(
            eq(schema.fieldOverrides.subjectType, "manifestation"),
            inArray(schema.fieldOverrides.subjectId, manifestationIds),
          ),
        ),
      this.db
        .select()
        .from(schema.fieldOverrides)
        .where(
          and(
            eq(schema.fieldOverrides.subjectType, "expression"),
            inArray(schema.fieldOverrides.subjectId, expressionIds),
          ),
        ),
      this.db
        .select()
        .from(schema.metadataRecords)
        .where(
          and(
            eq(schema.metadataRecords.subjectType, "manifestation"),
            inArray(schema.metadataRecords.subjectId, manifestationIds),
          ),
        ),
      this.db
        .select()
        .from(schema.metadataRecords)
        .where(
          and(
            eq(schema.metadataRecords.subjectType, "expression"),
            inArray(schema.metadataRecords.subjectId, expressionIds),
          ),
        ),
      this.db
        .select()
        .from(schema.creativeWorkIdentifiers)
        .where(
          and(
            eq(schema.creativeWorkIdentifiers.subjectType, "manifestation"),
            inArray(schema.creativeWorkIdentifiers.subjectId, manifestationIds),
          ),
        ),
      this.db
        .select({
          targetId: schema.personCredits.targetId,
          role: schema.personCredits.role,
          sortOrder: schema.personCredits.sortOrder,
          peopleId: schema.personCredits.peopleId,
          personName: schema.people.name,
          personSlug: schema.people.slug,
        })
        .from(schema.personCredits)
        .innerJoin(
          schema.people,
          eq(schema.personCredits.peopleId, schema.people.id),
        )
        .where(
          and(
            eq(schema.personCredits.targetType, "manifestation"),
            inArray(schema.personCredits.targetId, manifestationIds),
          ),
        )
        .orderBy(asc(schema.personCredits.sortOrder)),
    ]);

    const manifOverrideMap = new Map<string, Map<string, unknown>>();
    for (const row of manifOverrides) {
      const m = manifOverrideMap.get(row.subjectId) ?? new Map();
      m.set(row.field, row.value);
      manifOverrideMap.set(row.subjectId, m);
    }

    const exprOverrideMap = new Map<string, Map<string, unknown>>();
    for (const row of exprOverrides) {
      const m = exprOverrideMap.get(row.subjectId) ?? new Map();
      m.set(row.field, row.value);
      exprOverrideMap.set(row.subjectId, m);
    }

    const manifPayloadMap = new Map<string, Record<string, unknown>>();
    for (const rec of manifRecords) {
      if (!rec.subjectId) continue;
      const cur = manifPayloadMap.get(rec.subjectId) ?? {};
      manifPayloadMap.set(rec.subjectId, { ...cur, ...rec.payload });
    }

    const exprPayloadMap = new Map<string, Record<string, unknown>>();
    for (const rec of exprRecords) {
      if (!rec.subjectId) continue;
      const cur = exprPayloadMap.get(rec.subjectId) ?? {};
      exprPayloadMap.set(rec.subjectId, { ...cur, ...rec.payload });
    }

    const identifiersByManif = new Map<string, EditionIdentifierDto[]>();
    for (const row of identifierRows) {
      const list = identifiersByManif.get(row.subjectId) ?? [];
      list.push({
        id: row.id,
        type: row.identifierType,
        value: row.value,
        source: row.source,
      });
      identifiersByManif.set(row.subjectId, list);
    }

    const creditsByManif = new Map<string, EditionContributorDto[]>();
    for (const row of creditRows) {
      const list = creditsByManif.get(row.targetId) ?? [];
      list.push({
        name: row.personName,
        role: row.role,
        peopleId: row.peopleId,
        peopleSlug: row.personSlug,
        source: "explicit",
      });
      creditsByManif.set(row.targetId, list);
    }

    const editions: ResolvedEditionDetail[] = manifestations.map((m) => {
      const mOv = manifOverrideMap.get(m.id);
      const eOv = exprOverrideMap.get(m.expressionId);
      const mRec = manifPayloadMap.get(m.id);
      const eRec = exprPayloadMap.get(m.expressionId);

      function readExplicit<T>(
        ov: Map<string, unknown> | undefined,
        rec: Record<string, unknown> | undefined,
        field: string,
      ): T | null | undefined {
        if (ov && ov.has(field)) {
          const val = ov.get(field);
          return val === null || val === "" ? null : (val as T);
        }
        if (
          rec &&
          rec[field] !== undefined &&
          rec[field] !== null &&
          rec[field] !== ""
        ) {
          return rec[field] as T;
        }
        return undefined;
      }

      // Field-specific resolution:
      // - Inheritable fields check Manifestation -> Expression -> Work
      // - Edition-only fields (publisher, publicationDate, editionStatement, physicalFormat, pageCount, identifiers)
      //   NEVER inherit or fabricate from Work.
      function resolveInheritable<T>(
        field: EditionScalarField,
        workVal: T | null,
      ): ResolvedEditionField<T> {
        const mVal = readExplicit<T>(mOv, mRec, field);
        if (mVal !== undefined) {
          return mVal === null
            ? { value: null, source: "missing" }
            : { value: mVal, source: "explicit" };
        }
        const eVal = readExplicit<T>(eOv, eRec, field);
        if (eVal !== undefined && eVal !== null) {
          return {
            value: eVal,
            source: "inherited",
            inheritedFrom: "expression",
          };
        }
        if (workVal !== null && workVal !== "") {
          return { value: workVal, source: "inherited", inheritedFrom: "work" };
        }
        return { value: null, source: "missing" };
      }

      function resolveEditionOnly<T>(
        field: EditionScalarField,
      ): ResolvedEditionField<T> {
        const mVal = readExplicit<T>(mOv, mRec, field);
        if (mVal !== undefined && mVal !== null) {
          return { value: mVal, source: "explicit" };
        }
        return { value: null, source: "missing" };
      }

      // Identifiers: union of creative_work_identifiers + manifestation.externalIdType/externalId
      // NEVER inherited from Work.
      const idList = [...(identifiersByManif.get(m.id) ?? [])];
      if (m.externalIdType && m.externalId) {
        const exists = idList.some(
          (i) =>
            i.type.toLowerCase() === m.externalIdType!.toLowerCase() &&
            i.value === m.externalId,
        );
        if (!exists) {
          idList.unshift({
            type: m.externalIdType,
            value: m.externalId,
            source: "manifestation",
          });
        }
      }

      // Contributors: explicit manifestation person_credits + custom contributors override,
      // falling back to Work contributors only when edition has none (explicitly marked inherited).
      const explicitCredits = creditsByManif.get(m.id) ?? [];
      const extraRaw = readExplicit<Array<{ name: string; role: string }>>(
        mOv,
        mRec,
        "contributors",
      );
      const explicitAll: EditionContributorDto[] = [
        ...explicitCredits,
        ...(Array.isArray(extraRaw)
          ? extraRaw
              .filter(
                (c) =>
                  c?.name &&
                  !explicitCredits.some(
                    (ec) =>
                      ec.name === c.name &&
                      ec.role === (c.role || "contributor"),
                  ),
              )
              .map((c) => ({
                name: c.name,
                role: c.role || "contributor",
                peopleId: null,
                peopleSlug: null,
                source: "explicit" as const,
              }))
          : []),
      ];

      const contributors: EditionContributorDto[] =
        explicitAll.length > 0
          ? explicitAll
          : workFallback.contributors.map((c) => ({
              ...c,
              source: "inherited" as const,
            }));

      const narrators = contributors.filter(
        (c) => c.role.toLowerCase() === "narrator",
      );

      const explicitCover = m.coverFileId ?? null;
      const resolvedCoverFileId =
        explicitCover ?? workFallback.coverFileId ?? null;
      const coverSource: FieldResolutionSource = explicitCover
        ? "explicit"
        : workFallback.coverFileId
          ? "inherited"
          : "missing";

      return {
        id: m.id,
        expressionId: m.expressionId,
        expressionLabel: exprMap.get(m.expressionId)?.label ?? null,
        label: m.label,
        externalIdType: m.externalIdType,
        externalId: m.externalId,
        coverFileId: explicitCover,
        resolvedCoverFileId,
        coverSource,
        createdAt: m.createdAt.toISOString(),
        bibliographic: {
          title: resolveInheritable<string>("title", workFallback.title),
          subtitle: resolveInheritable<string>(
            "subtitle",
            workFallback.subtitle,
          ),
          publisher: resolveEditionOnly<string>("publisher"),
          publicationDate: resolveEditionOnly<string>("publicationDate"),
          language: resolveInheritable<string>(
            "language",
            workFallback.language,
          ),
          editionStatement: resolveEditionOnly<string>("editionStatement"),
          physicalFormat: resolveEditionOnly<string>("physicalFormat"),
          pageCount: resolveEditionOnly<number>("pageCount"),
        },
        identifiers: idList,
        contributors,
        narrators,
      };
    });

    return {
      expressions: expressions.map((e) => ({
        id: e.id,
        label: e.label,
        createdAt: e.createdAt.toISOString(),
      })),
      editions,
    };
  }

  async createEdition(
    workType: string,
    workId: string,
    userId: string,
    input: EditionPatchInput & {
      expressionId?: string;
      expressionLabel?: string;
    },
  ): Promise<string> {
    let expressionId = input.expressionId;
    if (expressionId) {
      const expr = await this.db.query.creativeWorkExpressions.findFirst({
        where: and(
          eq(schema.creativeWorkExpressions.id, expressionId),
          eq(schema.creativeWorkExpressions.workType, workType),
          eq(schema.creativeWorkExpressions.workId, workId),
        ),
      });
      if (!expr) throw new NotFoundError("Expression not found for work");
    } else {
      const existing = await this.db.query.creativeWorkExpressions.findFirst({
        where: and(
          eq(schema.creativeWorkExpressions.workType, workType),
          eq(schema.creativeWorkExpressions.workId, workId),
        ),
      });
      if (existing) {
        expressionId = existing.id;
      } else {
        expressionId = generateId();
        await this.db.insert(schema.creativeWorkExpressions).values({
          id: expressionId,
          workType,
          workId,
          label: input.expressionLabel ?? "Default expression",
        });
      }
    }

    const firstId = input.identifiers?.[0];
    const manifestationId = generateId();
    await this.db.insert(schema.creativeWorkManifestations).values({
      id: manifestationId,
      expressionId,
      label: input.label ?? input.editionStatement ?? "Edition",
      externalIdType: firstId?.type ?? null,
      externalId: firstId?.value ?? null,
      coverFileId: input.coverFileId ?? null,
    });

    await this.applyEditionPatch(manifestationId, userId, input);
    return manifestationId;
  }

  async updateEdition(
    workType: string,
    workId: string,
    manifestationId: string,
    userId: string,
    input: EditionPatchInput,
  ): Promise<void> {
    await this.ensureManifestationBelongsToWork(
      workType,
      workId,
      manifestationId,
    );

    const updates: Partial<
      typeof schema.creativeWorkManifestations.$inferInsert
    > = {};
    if (input.label !== undefined) updates.label = input.label;
    if (input.coverFileId !== undefined)
      updates.coverFileId = input.coverFileId;
    if (input.identifiers !== undefined) {
      const primary = input.identifiers[0];
      updates.externalIdType = primary?.type ?? null;
      updates.externalId = primary?.value ?? null;
    }
    if (Object.keys(updates).length > 0) {
      await this.db
        .update(schema.creativeWorkManifestations)
        .set(updates)
        .where(eq(schema.creativeWorkManifestations.id, manifestationId));
    }

    await this.applyEditionPatch(manifestationId, userId, input);
  }

  async deleteEdition(
    workType: string,
    workId: string,
    manifestationId: string,
  ): Promise<void> {
    await this.ensureManifestationBelongsToWork(
      workType,
      workId,
      manifestationId,
    );

    const activeReps = await this.db
      .select({ id: schema.representations.id })
      .from(schema.representations)
      .where(
        and(
          eq(schema.representations.manifestationId, manifestationId),
          eq(schema.representations.status, "active"),
        ),
      );
    if (activeReps.length > 0) {
      throw new ValidationError(
        "Cannot delete an edition that still has active representations; remove or reassign them first.",
      );
    }

    await this.db
      .delete(schema.fieldOverrides)
      .where(
        and(
          eq(schema.fieldOverrides.subjectType, "manifestation"),
          eq(schema.fieldOverrides.subjectId, manifestationId),
        ),
      );
    await this.db
      .delete(schema.metadataFieldProvenance)
      .where(
        and(
          eq(schema.metadataFieldProvenance.subjectType, "manifestation"),
          eq(schema.metadataFieldProvenance.subjectId, manifestationId),
        ),
      );
    await this.db
      .delete(schema.creativeWorkIdentifiers)
      .where(
        and(
          eq(schema.creativeWorkIdentifiers.subjectType, "manifestation"),
          eq(schema.creativeWorkIdentifiers.subjectId, manifestationId),
        ),
      );
    await this.db
      .delete(schema.personCredits)
      .where(
        and(
          eq(schema.personCredits.targetType, "manifestation"),
          eq(schema.personCredits.targetId, manifestationId),
        ),
      );
    await this.db
      .delete(schema.customFieldValues)
      .where(eq(schema.customFieldValues.subjectId, manifestationId));
    await this.db
      .delete(schema.creativeWorkManifestations)
      .where(eq(schema.creativeWorkManifestations.id, manifestationId));
  }

  async ensureManifestationBelongsToWork(
    workType: string,
    workId: string,
    manifestationId: string,
  ) {
    const rows = await this.db
      .select({
        manifestation: schema.creativeWorkManifestations,
        expression: schema.creativeWorkExpressions,
      })
      .from(schema.creativeWorkManifestations)
      .innerJoin(
        schema.creativeWorkExpressions,
        eq(
          schema.creativeWorkManifestations.expressionId,
          schema.creativeWorkExpressions.id,
        ),
      )
      .where(
        and(
          eq(schema.creativeWorkManifestations.id, manifestationId),
          eq(schema.creativeWorkExpressions.workType, workType),
          eq(schema.creativeWorkExpressions.workId, workId),
        ),
      );
    if (rows.length === 0) {
      throw new NotFoundError("Edition not found for this work");
    }
    return rows[0]!;
  }

  private async applyEditionPatch(
    manifestationId: string,
    userId: string,
    input: EditionPatchInput,
  ) {
    const now = new Date();
    for (const field of EDITION_SCALAR_FIELDS) {
      const value = input[field];
      if (value === undefined) continue;

      if (value === null || value === "") {
        await this.db
          .delete(schema.fieldOverrides)
          .where(
            and(
              eq(schema.fieldOverrides.subjectType, "manifestation"),
              eq(schema.fieldOverrides.subjectId, manifestationId),
              eq(schema.fieldOverrides.field, field),
            ),
          );
        await this.db
          .delete(schema.metadataFieldProvenance)
          .where(
            and(
              eq(schema.metadataFieldProvenance.subjectType, "manifestation"),
              eq(schema.metadataFieldProvenance.subjectId, manifestationId),
              eq(schema.metadataFieldProvenance.field, field),
            ),
          );
        continue;
      }

      await this.db
        .insert(schema.fieldOverrides)
        .values({
          id: generateId(),
          subjectType: "manifestation",
          subjectId: manifestationId,
          field,
          value,
          setByUserId: userId,
        })
        .onConflictDoUpdate({
          target: [
            schema.fieldOverrides.subjectType,
            schema.fieldOverrides.subjectId,
            schema.fieldOverrides.field,
          ],
          set: { value, setByUserId: userId },
        });

      await this.db
        .insert(schema.metadataFieldProvenance)
        .values({
          subjectType: "manifestation",
          subjectId: manifestationId,
          field,
          sourceKey: "manual",
          sourceCategory: "manual",
          origin: "manual",
          updatedByUserId: userId,
          updatedAt: now,
        })
        .onConflictDoUpdate({
          target: [
            schema.metadataFieldProvenance.subjectType,
            schema.metadataFieldProvenance.subjectId,
            schema.metadataFieldProvenance.field,
          ],
          set: {
            sourceKey: "manual",
            sourceCategory: "manual",
            origin: "manual",
            updatedByUserId: userId,
            updatedAt: now,
          },
        });
    }

    if (input.identifiers !== undefined) {
      await this.db
        .delete(schema.creativeWorkIdentifiers)
        .where(
          and(
            eq(schema.creativeWorkIdentifiers.subjectType, "manifestation"),
            eq(schema.creativeWorkIdentifiers.subjectId, manifestationId),
          ),
        );
      const cleaned = input.identifiers
        .map((i) => ({
          type: i.type.trim().toLowerCase(),
          value: i.value.trim(),
        }))
        .filter((i) => i.type && i.value);
      for (const item of cleaned) {
        await this.db
          .insert(schema.creativeWorkIdentifiers)
          .values({
            id: generateId(),
            subjectType: "manifestation",
            subjectId: manifestationId,
            identifierType: item.type,
            value: item.value,
            source: "manual",
          })
          .onConflictDoNothing();
      }
    }

    if (input.contributors !== undefined) {
      await this.db
        .delete(schema.personCredits)
        .where(
          and(
            eq(schema.personCredits.targetType, "manifestation"),
            eq(schema.personCredits.targetId, manifestationId),
          ),
        );
      const unlinked: Array<{ name: string; role: string }> = [];
      for (let idx = 0; idx < input.contributors.length; idx++) {
        const c = input.contributors[idx]!;
        if (!c.name.trim()) continue;
        const role = c.role.trim() || "contributor";
        if (c.peopleId) {
          await this.db
            .insert(schema.personCredits)
            .values({
              id: generateId(),
              peopleId: c.peopleId,
              targetType: "manifestation",
              targetId: manifestationId,
              role,
              sortOrder: idx,
            })
            .onConflictDoNothing();
        } else {
          unlinked.push({ name: c.name.trim(), role });
        }
      }
      if (unlinked.length > 0) {
        await this.db
          .insert(schema.fieldOverrides)
          .values({
            id: generateId(),
            subjectType: "manifestation",
            subjectId: manifestationId,
            field: "contributors",
            value: unlinked,
            setByUserId: userId,
          })
          .onConflictDoUpdate({
            target: [
              schema.fieldOverrides.subjectType,
              schema.fieldOverrides.subjectId,
              schema.fieldOverrides.field,
            ],
            set: { value: unlinked, setByUserId: userId },
          });
      } else {
        await this.db
          .delete(schema.fieldOverrides)
          .where(
            and(
              eq(schema.fieldOverrides.subjectType, "manifestation"),
              eq(schema.fieldOverrides.subjectId, manifestationId),
              eq(schema.fieldOverrides.field, "contributors"),
            ),
          );
      }
    }
  }
}
