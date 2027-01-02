import { and, asc, desc, eq, inArray, isNull, or } from "drizzle-orm";
import type { Database } from "../../db/client.js";
import * as schema from "../../db/schema.js";
import { generateId } from "../../security/crypto.js";
import {
  ForbiddenError,
  NotFoundError,
  ValidationError,
} from "../../../shared/errors.js";
import {
  BUILTIN_RATING_TEMPLATES,
  calculateWeightedCanonicalScore,
  canonicalToStars,
  DEFAULT_USER_RATING_PREFERENCES,
  INSTANCE_USER_RATING_DEFAULTS_KEY,
  shouldPreserveMorePreciseLocalRating,
  toCanonicalScore,
  USER_RATING_PREFERENCES_KEY,
  userRatingPreferencesSchema,
  type ExternalRatingProvenance,
  type RatingCriterion,
  type RatingEventType,
  type RatingModuleId,
  type RatingSourceScale,
  type RatingTemplatePublic,
  type SimpleRatingScale,
  type SubjectRatingSummary,
  type UserAdvancedRatingPublic,
  type UserExperienceAttributePublic,
  type UserRatingEventPublic,
  type UserRatingPreferences,
} from "../../../shared/user-ratings.js";
import {
  readUserPreferenceJsonKey,
  setUserPreferenceJsonKey,
  userPreferenceJsonKeyExists,
} from "../settings/user-preference-json.js";
import type { z } from "zod";
import type {
  createRatingTemplateSchema,
  updateRatingTemplateSchema,
  upsertAdvancedRatingSchema,
  upsertExperienceAttributesSchema,
  upsertSimpleRatingSchema,
} from "../../../shared/user-ratings.js";

export class UserRatingService {
  private builtinsEnsured = false;

  constructor(private readonly db: Database) {}

  // --- Instance Defaults for New Users (Admin-configured, never overrides user preferences) ---

  async getInstanceUserDefaults(): Promise<UserRatingPreferences> {
    const row = await this.db.query.systemSettings.findFirst({
      where: eq(schema.systemSettings.key, INSTANCE_USER_RATING_DEFAULTS_KEY),
    });
    if (!row?.value) return DEFAULT_USER_RATING_PREFERENCES;
    const parsed = userRatingPreferencesSchema.safeParse(row.value);
    return parsed.success ? parsed.data : DEFAULT_USER_RATING_PREFERENCES;
  }

  async setInstanceUserDefaults(
    input: unknown,
  ): Promise<UserRatingPreferences> {
    const next = userRatingPreferencesSchema.parse(input);
    const existing = await this.db.query.systemSettings.findFirst({
      where: eq(schema.systemSettings.key, INSTANCE_USER_RATING_DEFAULTS_KEY),
    });
    if (existing) {
      await this.db
        .update(schema.systemSettings)
        .set({ value: next, updatedAt: new Date() })
        .where(
          eq(schema.systemSettings.key, INSTANCE_USER_RATING_DEFAULTS_KEY),
        );
    } else {
      await this.db.insert(schema.systemSettings).values({
        key: INSTANCE_USER_RATING_DEFAULTS_KEY,
        value: next,
      });
    }
    return next;
  }

  // --- User-Owned Rating Preferences (Global + Optional Per-Module Overrides) ---

  async getUserPreferences(userId: string): Promise<UserRatingPreferences> {
    const hasCustom = await userPreferenceJsonKeyExists(
      this.db,
      userId,
      USER_RATING_PREFERENCES_KEY,
    );
    if (!hasCustom) {
      return this.getInstanceUserDefaults();
    }
    const raw = await readUserPreferenceJsonKey(
      this.db,
      userId,
      USER_RATING_PREFERENCES_KEY,
    );
    const parsed = userRatingPreferencesSchema.safeParse(raw);
    return parsed.success ? parsed.data : this.getInstanceUserDefaults();
  }

  async setUserPreferences(
    userId: string,
    input: unknown,
  ): Promise<UserRatingPreferences> {
    const current = await this.getUserPreferences(userId);
    const patch =
      input && typeof input === "object"
        ? (input as Record<string, unknown>)
        : {};
    const merged = userRatingPreferencesSchema.parse({
      ...current,
      ...patch,
      moduleOverrides:
        patch.moduleOverrides !== undefined
          ? patch.moduleOverrides
          : current.moduleOverrides,
    });
    await setUserPreferenceJsonKey(
      this.db,
      userId,
      USER_RATING_PREFERENCES_KEY,
      merged,
    );
    // Changing preferences NEVER modifies or rounds existing ratings in user_ratings!
    return merged;
  }

  // --- Built-In & User-Defined CAWPILE-Inspired Templates with Immutable Revisions ---

  async ensureBuiltinTemplates(): Promise<void> {
    if (this.builtinsEnsured) return;
    const existing = await this.db
      .select({
        id: schema.ratingTemplates.id,
        moduleId: schema.ratingTemplates.moduleId,
      })
      .from(schema.ratingTemplates)
      .where(isNull(schema.ratingTemplates.ownerUserId));
    const existingModules = new Set(existing.map((r) => r.moduleId));

    for (const tpl of BUILTIN_RATING_TEMPLATES) {
      if (existingModules.has(tpl.moduleId)) continue;
      const templateId = generateId();
      const revisionId = generateId();
      await this.db.transaction(async (tx) => {
        await tx.insert(schema.ratingTemplates).values({
          id: templateId,
          ownerUserId: null,
          moduleId: tpl.moduleId,
          name: tpl.name,
          description: tpl.description,
          isDefault: true,
          currentRevisionId: revisionId,
        });
        await tx.insert(schema.ratingTemplateRevisions).values({
          id: revisionId,
          templateId,
          versionNumber: 1,
          criteriaJson: tpl.criteria,
        });
      });
    }
    this.builtinsEnsured = true;
  }

  async listTemplatesForUser(
    userId: string,
    moduleId?: RatingModuleId,
  ): Promise<RatingTemplatePublic[]> {
    await this.ensureBuiltinTemplates();
    const ownerFilter = or(
      isNull(schema.ratingTemplates.ownerUserId),
      eq(schema.ratingTemplates.ownerUserId, userId),
    );
    const where = moduleId
      ? and(ownerFilter, eq(schema.ratingTemplates.moduleId, moduleId))
      : ownerFilter;

    const templates = await this.db
      .select()
      .from(schema.ratingTemplates)
      .where(where)
      .orderBy(
        asc(schema.ratingTemplates.moduleId),
        asc(schema.ratingTemplates.name),
      );

    if (templates.length === 0) return [];
    const revIds = templates
      .map((t) => t.currentRevisionId)
      .filter((id): id is string => Boolean(id));
    const revisions = revIds.length
      ? await this.db
          .select()
          .from(schema.ratingTemplateRevisions)
          .where(inArray(schema.ratingTemplateRevisions.id, revIds))
      : [];
    const revMap = new Map(revisions.map((r) => [r.id, r]));

    return templates.map((t) => {
      const rev = t.currentRevisionId
        ? revMap.get(t.currentRevisionId)
        : undefined;
      return {
        id: t.id,
        ownerUserId: t.ownerUserId,
        isBuiltIn: t.ownerUserId === null,
        moduleId: t.moduleId as RatingModuleId,
        name: t.name,
        description: t.description,
        isDefault: t.isDefault,
        currentRevisionId: t.currentRevisionId ?? "",
        versionNumber: rev?.versionNumber ?? 1,
        criteria: (rev?.criteriaJson ?? []) as RatingCriterion[],
      };
    });
  }

  async createUserTemplate(
    userId: string,
    input: z.infer<typeof createRatingTemplateSchema>,
  ): Promise<RatingTemplatePublic> {
    const templateId = generateId();
    const revisionId = generateId();
    await this.db.transaction(async (tx) => {
      if (input.isDefault) {
        await tx
          .update(schema.ratingTemplates)
          .set({ isDefault: false, updatedAt: new Date() })
          .where(
            and(
              eq(schema.ratingTemplates.ownerUserId, userId),
              eq(schema.ratingTemplates.moduleId, input.moduleId),
            ),
          );
      }
      await tx.insert(schema.ratingTemplates).values({
        id: templateId,
        ownerUserId: userId,
        moduleId: input.moduleId,
        name: input.name,
        description: input.description ?? null,
        isDefault: input.isDefault ?? false,
        currentRevisionId: revisionId,
      });
      await tx.insert(schema.ratingTemplateRevisions).values({
        id: revisionId,
        templateId,
        versionNumber: 1,
        criteriaJson: input.criteria,
      });
    });

    const list = await this.listTemplatesForUser(userId, input.moduleId);
    const created = list.find((t) => t.id === templateId);
    if (!created) throw new NotFoundError("Template not found");
    return created;
  }

  /**
   * Editing criteria creates a NEW immutable template revision.
   * Existing user_advanced_ratings remain pinned to their original template_revision_id
   * so historical ratings are NEVER silently rewritten.
   */
  async updateUserTemplate(
    userId: string,
    templateId: string,
    input: z.infer<typeof updateRatingTemplateSchema>,
  ): Promise<RatingTemplatePublic> {
    const existing = await this.db.query.ratingTemplates.findFirst({
      where: eq(schema.ratingTemplates.id, templateId),
    });
    if (!existing) throw new NotFoundError("Template not found");
    if (existing.ownerUserId !== userId) {
      throw new ForbiddenError("You can only edit your own rating templates");
    }

    await this.db.transaction(async (tx) => {
      let nextRevisionId = existing.currentRevisionId;
      if (input.criteria) {
        const latest = await tx
          .select({
            versionNumber: schema.ratingTemplateRevisions.versionNumber,
          })
          .from(schema.ratingTemplateRevisions)
          .where(eq(schema.ratingTemplateRevisions.templateId, templateId))
          .orderBy(desc(schema.ratingTemplateRevisions.versionNumber))
          .limit(1);
        const nextVersion = (latest[0]?.versionNumber ?? 0) + 1;
        nextRevisionId = generateId();
        await tx.insert(schema.ratingTemplateRevisions).values({
          id: nextRevisionId,
          templateId,
          versionNumber: nextVersion,
          criteriaJson: input.criteria,
        });
      }

      if (input.isDefault) {
        await tx
          .update(schema.ratingTemplates)
          .set({ isDefault: false, updatedAt: new Date() })
          .where(
            and(
              eq(schema.ratingTemplates.ownerUserId, userId),
              eq(schema.ratingTemplates.moduleId, existing.moduleId),
            ),
          );
      }

      await tx
        .update(schema.ratingTemplates)
        .set({
          ...(input.name !== undefined && { name: input.name }),
          ...(input.description !== undefined && {
            description: input.description,
          }),
          ...(input.isDefault !== undefined && { isDefault: input.isDefault }),
          currentRevisionId: nextRevisionId,
          updatedAt: new Date(),
        })
        .where(eq(schema.ratingTemplates.id, templateId));
    });

    const list = await this.listTemplatesForUser(
      userId,
      existing.moduleId as RatingModuleId,
    );
    const updated = list.find((t) => t.id === templateId);
    if (!updated) throw new NotFoundError("Template not found");
    return updated;
  }

  async deleteUserTemplate(userId: string, templateId: string): Promise<void> {
    const existing = await this.db.query.ratingTemplates.findFirst({
      where: eq(schema.ratingTemplates.id, templateId),
    });
    if (!existing) throw new NotFoundError("Template not found");
    if (existing.ownerUserId !== userId) {
      throw new ForbiddenError("You can only delete your own rating templates");
    }
    const inUse = await this.db.query.userAdvancedRatings.findFirst({
      where: eq(schema.userAdvancedRatings.templateId, templateId),
    });
    if (inUse) {
      throw new ValidationError(
        "Cannot delete a template that is referenced by historical ratings",
      );
    }
    await this.db
      .delete(schema.ratingTemplates)
      .where(eq(schema.ratingTemplates.id, templateId));
  }

  // --- Canonical Simple & Advanced Ratings + Cross-User Aggregates ---

  async getSubjectRatingSummary(
    userId: string,
    subjectType: string,
    subjectId: string,
  ): Promise<SubjectRatingSummary> {
    const [rawRows, advRow, blockRows] = await Promise.all([
      this.db
        .select({
          userId: schema.userRatings.userId,
          rating: schema.userRatings.rating,
          canonicalScore: schema.userRatings.canonicalScore,
          sourceScale: schema.userRatings.sourceScale,
          sourceValue: schema.userRatings.sourceValue,
          externalProvenanceJson: schema.userRatings.externalProvenanceJson,
          visibility: schema.userRatings.visibility,
          updatedAt: schema.userRatings.updatedAt,
          disabledAt: schema.users.disabledAt,
        })
        .from(schema.userRatings)
        .innerJoin(schema.users, eq(schema.users.id, schema.userRatings.userId))
        .where(
          and(
            eq(schema.userRatings.subjectType, subjectType),
            eq(schema.userRatings.subjectId, subjectId),
          ),
        ),
      this.db.query.userAdvancedRatings.findFirst({
        where: and(
          eq(schema.userAdvancedRatings.userId, userId),
          eq(schema.userAdvancedRatings.subjectType, subjectType),
          eq(schema.userAdvancedRatings.subjectId, subjectId),
        ),
      }),
      this.db
        .select({
          blocker: schema.userBlocks.blockerUserId,
          blocked: schema.userBlocks.blockedUserId,
        })
        .from(schema.userBlocks)
        .where(
          or(
            eq(schema.userBlocks.blockerUserId, userId),
            eq(schema.userBlocks.blockedUserId, userId),
          ),
        ),
    ]);

    const followRows = await this.db
      .select({ followedId: schema.userFollows.followedUserId })
      .from(schema.userFollows)
      .where(eq(schema.userFollows.followerUserId, userId));
    const followedSet = new Set(followRows.map((f) => f.followedId));

    const blockedSet = new Set<string>();
    for (const b of blockRows) {
      if (b.blocker !== userId) blockedSet.add(b.blocker);
      if (b.blocked !== userId) blockedSet.add(b.blocked);
    }

    const mine = rawRows.find((r) => r.userId === userId);
    const visibleRows = rawRows.filter((r) => {
      if (r.userId === userId) return !r.disabledAt;
      if (r.disabledAt) return false;
      if (blockedSet.has(r.userId)) return false;
      if (r.visibility === "private") return false;
      if (r.visibility === "followers") return followedSet.has(r.userId);
      return true;
    });

    const count = visibleRows.length;
    const sumCanonical = visibleRows.reduce(
      (acc, r) => acc + (r.canonicalScore ?? r.rating * 20),
      0,
    );
    const avgCanonical =
      count > 0 ? Math.round((sumCanonical / count) * 100) / 100 : null;
    let advanced: UserAdvancedRatingPublic | null = null;
    if (advRow) {
      const [tpl, rev] = await Promise.all([
        this.db.query.ratingTemplates.findFirst({
          where: eq(schema.ratingTemplates.id, advRow.templateId),
        }),
        this.db.query.ratingTemplateRevisions.findFirst({
          where: eq(
            schema.ratingTemplateRevisions.id,
            advRow.templateRevisionId,
          ),
        }),
      ]);
      advanced = {
        id: advRow.id,
        templateId: advRow.templateId,
        templateRevisionId: advRow.templateRevisionId,
        templateName: tpl?.name ?? "Custom Template",
        templateVersionNumber: rev?.versionNumber ?? 1,
        criteria: (rev?.criteriaJson ?? []) as RatingCriterion[],
        criteriaScores: advRow.criteriaScoresJson ?? {},
        calculatedCanonicalScore: advRow.calculatedCanonicalScore,
        manualOverrideCanonicalScore: advRow.manualOverrideCanonicalScore,
        effectiveCanonicalScore:
          advRow.manualOverrideCanonicalScore ??
          advRow.calculatedCanonicalScore,
        notes: advRow.notes,
        updatedAt: advRow.updatedAt.toISOString(),
      };
    }

    return {
      subjectType,
      subjectId,
      userRating: mine
        ? {
            canonicalScore: mine.canonicalScore ?? mine.rating * 20,
            starValue: mine.rating,
            sourceScale: mine.sourceScale as RatingSourceScale,
            sourceValue: mine.sourceValue ?? mine.rating,
            externalProvenance:
              (mine.externalProvenanceJson as ExternalRatingProvenance | null) ??
              null,
            advanced,
            updatedAt: mine.updatedAt.toISOString(),
          }
        : null,
      aggregate: {
        count,
        averageCanonicalScore: avgCanonical,
        averageStarValue:
          avgCanonical !== null ? canonicalToStars(avgCanonical) : null,
      },
    };
  }

  async saveSimpleRating(
    userId: string,
    subjectType: string,
    subjectId: string,
    input: z.infer<typeof upsertSimpleRatingSchema>,
    options?: { preserveMorePreciseLocal?: boolean },
  ): Promise<{ saved: boolean; summary: SubjectRatingSummary }> {
    const existing = await this.db.query.userRatings.findFirst({
      where: and(
        eq(schema.userRatings.userId, userId),
        eq(schema.userRatings.subjectType, subjectType),
        eq(schema.userRatings.subjectId, subjectId),
      ),
    });

    if (options?.preserveMorePreciseLocal && existing) {
      const localCanonical = existing.canonicalScore ?? existing.rating * 20;
      if (
        shouldPreserveMorePreciseLocalRating(
          localCanonical,
          input.value,
          input.scale,
        )
      ) {
        return {
          saved: false,
          summary: await this.getSubjectRatingSummary(
            userId,
            subjectType,
            subjectId,
          ),
        };
      }
    }

    const canonicalScore = toCanonicalScore(input.value, input.scale);
    const starValue = canonicalToStars(canonicalScore);
    const now = new Date();
    const resolvedEventType: RatingEventType =
      input.eventType ??
      (input.occurrenceId
        ? "occurrence_rating"
        : existing
          ? "re_rating"
          : "initial");

    await this.db.transaction(async (tx) => {
      await tx
        .insert(schema.userRatings)
        .values({
          userId,
          subjectType,
          subjectId,
          rating: starValue,
          canonicalScore,
          sourceScale: input.scale,
          sourceValue: input.value,
          externalProvenanceJson: input.externalProvenance ?? null,
          updatedAt: now,
        })
        .onConflictDoUpdate({
          target: [
            schema.userRatings.userId,
            schema.userRatings.subjectType,
            schema.userRatings.subjectId,
          ],
          set: {
            rating: starValue,
            canonicalScore,
            sourceScale: input.scale,
            sourceValue: input.value,
            externalProvenanceJson: input.externalProvenance ?? null,
            updatedAt: now,
          },
        });

      await tx.insert(schema.userRatingEvents).values({
        id: generateId(),
        userId,
        subjectType,
        subjectId,
        eventType: resolvedEventType,
        rating: starValue,
        canonicalScore,
        sourceScale: input.scale,
        sourceValue: input.value,
        occurrenceId: input.occurrenceId ?? null,
        note: input.note ?? null,
        recordedAt: now,
      });
    });

    return {
      saved: true,
      summary: await this.getSubjectRatingSummary(
        userId,
        subjectType,
        subjectId,
      ),
    };
  }

  async saveAdvancedRating(
    userId: string,
    subjectType: string,
    subjectId: string,
    input: z.infer<typeof upsertAdvancedRatingSchema>,
  ): Promise<SubjectRatingSummary> {
    await this.ensureBuiltinTemplates();
    const template = await this.db.query.ratingTemplates.findFirst({
      where: eq(schema.ratingTemplates.id, input.templateId),
    });
    if (!template || !template.currentRevisionId) {
      throw new NotFoundError("Rating template not found");
    }
    if (template.ownerUserId !== null && template.ownerUserId !== userId) {
      throw new ForbiddenError("Cannot use another user's private template");
    }

    const revision = await this.db.query.ratingTemplateRevisions.findFirst({
      where: eq(schema.ratingTemplateRevisions.id, template.currentRevisionId),
    });
    if (!revision) throw new NotFoundError("Template revision not found");

    const criteria = revision.criteriaJson as RatingCriterion[];
    const calculatedRaw = calculateWeightedCanonicalScore(
      criteria,
      input.criteriaScores,
    );
    if (calculatedRaw === null && input.manualOverrideCanonicalScore == null) {
      throw new ValidationError(
        "Score at least one rating criterion or provide a manual override",
      );
    }
    const calculatedCanonicalScore =
      calculatedRaw ??
      Math.round((input.manualOverrideCanonicalScore ?? 0) * 100) / 100;
    const effectiveCanonical =
      input.manualOverrideCanonicalScore != null
        ? Math.round(input.manualOverrideCanonicalScore * 100) / 100
        : calculatedCanonicalScore;
    const starValue = canonicalToStars(effectiveCanonical);
    const now = new Date();
    const existing = await this.db.query.userRatings.findFirst({
      where: and(
        eq(schema.userRatings.userId, userId),
        eq(schema.userRatings.subjectType, subjectType),
        eq(schema.userRatings.subjectId, subjectId),
      ),
    });
    const resolvedEventType: RatingEventType =
      input.eventType ??
      (input.occurrenceId
        ? "occurrence_rating"
        : existing
          ? "re_rating"
          : "initial");

    await this.db.transaction(async (tx) => {
      await tx
        .insert(schema.userAdvancedRatings)
        .values({
          id: generateId(),
          userId,
          subjectType,
          subjectId,
          templateId: template.id,
          templateRevisionId: revision.id,
          criteriaScoresJson: input.criteriaScores,
          calculatedCanonicalScore,
          manualOverrideCanonicalScore:
            input.manualOverrideCanonicalScore ?? null,
          notes: input.notes ?? null,
          updatedAt: now,
        })
        .onConflictDoUpdate({
          target: [
            schema.userAdvancedRatings.userId,
            schema.userAdvancedRatings.subjectType,
            schema.userAdvancedRatings.subjectId,
          ],
          set: {
            templateId: template.id,
            templateRevisionId: revision.id,
            criteriaScoresJson: input.criteriaScores,
            calculatedCanonicalScore,
            manualOverrideCanonicalScore:
              input.manualOverrideCanonicalScore ?? null,
            notes: input.notes ?? null,
            updatedAt: now,
          },
        });

      await tx
        .insert(schema.userRatings)
        .values({
          userId,
          subjectType,
          subjectId,
          rating: starValue,
          canonicalScore: effectiveCanonical,
          sourceScale: "advanced",
          sourceValue: effectiveCanonical,
          updatedAt: now,
        })
        .onConflictDoUpdate({
          target: [
            schema.userRatings.userId,
            schema.userRatings.subjectType,
            schema.userRatings.subjectId,
          ],
          set: {
            rating: starValue,
            canonicalScore: effectiveCanonical,
            sourceScale: "advanced",
            sourceValue: effectiveCanonical,
            updatedAt: now,
          },
        });

      await tx.insert(schema.userRatingEvents).values({
        id: generateId(),
        userId,
        subjectType,
        subjectId,
        eventType: resolvedEventType,
        rating: starValue,
        canonicalScore: effectiveCanonical,
        sourceScale: "advanced",
        sourceValue: effectiveCanonical,
        templateId: template.id,
        templateRevisionId: revision.id,
        criteriaScoresJson: input.criteriaScores,
        occurrenceId: input.occurrenceId ?? null,
        note: input.notes ?? null,
        recordedAt: now,
      });
    });

    return this.getSubjectRatingSummary(userId, subjectType, subjectId);
  }

  async clearRating(
    userId: string,
    subjectType: string,
    subjectId: string,
    options?: { note?: string | null },
  ): Promise<void> {
    const existing = await this.db.query.userRatings.findFirst({
      where: and(
        eq(schema.userRatings.userId, userId),
        eq(schema.userRatings.subjectType, subjectType),
        eq(schema.userRatings.subjectId, subjectId),
      ),
    });
    await this.db.transaction(async (tx) => {
      await tx
        .delete(schema.userAdvancedRatings)
        .where(
          and(
            eq(schema.userAdvancedRatings.userId, userId),
            eq(schema.userAdvancedRatings.subjectType, subjectType),
            eq(schema.userAdvancedRatings.subjectId, subjectId),
          ),
        );
      await tx
        .delete(schema.userRatings)
        .where(
          and(
            eq(schema.userRatings.userId, userId),
            eq(schema.userRatings.subjectType, subjectType),
            eq(schema.userRatings.subjectId, subjectId),
          ),
        );
      if (existing) {
        await tx.insert(schema.userRatingEvents).values({
          id: generateId(),
          userId,
          subjectType,
          subjectId,
          eventType: "removed",
          rating: null,
          canonicalScore: null,
          sourceScale: existing.sourceScale,
          sourceValue: null,
          note: options?.note ?? null,
          recordedAt: new Date(),
        });
      }
    });
  }

  async getRatingHistory(
    userId: string,
    subjectType: string,
    subjectId: string,
  ): Promise<UserRatingEventPublic[]> {
    const rows = await this.db
      .select()
      .from(schema.userRatingEvents)
      .where(
        and(
          eq(schema.userRatingEvents.userId, userId),
          eq(schema.userRatingEvents.subjectType, subjectType),
          eq(schema.userRatingEvents.subjectId, subjectId),
        ),
      )
      .orderBy(desc(schema.userRatingEvents.recordedAt));
    return rows.map((row) => ({
      id: row.id,
      eventType: row.eventType as RatingEventType,
      rating: row.rating ?? null,
      canonicalScore: row.canonicalScore ?? null,
      sourceScale: row.sourceScale ?? null,
      sourceValue: row.sourceValue ?? null,
      templateId: row.templateId ?? null,
      templateRevisionId: row.templateRevisionId ?? null,
      criteriaScores: row.criteriaScoresJson ?? null,
      occurrenceId: row.occurrenceId ?? null,
      note: row.note ?? null,
      recordedAt: row.recordedAt.toISOString(),
    }));
  }

  async getExperienceAttributes(
    userId: string,
    subjectType: string,
    subjectId: string,
  ): Promise<UserExperienceAttributePublic[]> {
    const rows = await this.db
      .select()
      .from(schema.userExperienceAttributes)
      .where(
        and(
          eq(schema.userExperienceAttributes.userId, userId),
          eq(schema.userExperienceAttributes.subjectType, subjectType),
          eq(schema.userExperienceAttributes.subjectId, subjectId),
        ),
      )
      .orderBy(asc(schema.userExperienceAttributes.attributeKey));
    return rows.map((row) => ({
      id: row.id,
      key: row.attributeKey,
      label: row.attributeLabel,
      valueNumber: row.valueNumber ?? null,
      valueText: row.valueText ?? null,
      scaleMax: row.scaleMax ?? null,
      updatedAt: row.updatedAt.toISOString(),
    }));
  }

  async saveExperienceAttributes(
    userId: string,
    subjectType: string,
    subjectId: string,
    input: z.infer<typeof upsertExperienceAttributesSchema>,
  ): Promise<UserExperienceAttributePublic[]> {
    const now = new Date();
    await this.db.transaction(async (tx) => {
      await tx
        .delete(schema.userExperienceAttributes)
        .where(
          and(
            eq(schema.userExperienceAttributes.userId, userId),
            eq(schema.userExperienceAttributes.subjectType, subjectType),
            eq(schema.userExperienceAttributes.subjectId, subjectId),
          ),
        );
      if (input.attributes.length > 0) {
        await tx.insert(schema.userExperienceAttributes).values(
          input.attributes.map((attr) => ({
            id: generateId(),
            userId,
            subjectType,
            subjectId,
            attributeKey: attr.key,
            attributeLabel: attr.label,
            valueNumber: attr.valueNumber ?? null,
            valueText: attr.valueText ?? null,
            scaleMax: attr.scaleMax ?? null,
            updatedAt: now,
          })),
        );
      }
    });
    return this.getExperienceAttributes(userId, subjectType, subjectId);
  }
}

export type { SimpleRatingScale };
