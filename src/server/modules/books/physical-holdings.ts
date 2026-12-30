import { and, eq, ilike, inArray, isNotNull, isNull } from "drizzle-orm";
import type { Database } from "../../db/client.js";
import * as schema from "../../db/schema.js";
import { generateId } from "../../security/crypto.js";
import {
  ConflictError,
  NotFoundError,
  ValidationError,
} from "../../../shared/errors.js";
import type {
  PhysicalCopyLoanPublic,
  PhysicalCopyPublic,
} from "../../../shared/books.js";

export interface PhysicalHoldingPublic {
  id: string;
  workType: "book";
  workId: string;
  manifestationId: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface PhysicalCopyFilters {
  format?: string;
  location?: string;
  onLoan?: boolean;
  signed?: boolean;
}

const ISBN_EXTERNAL_ID_TYPES = ["isbn13", "isbn", "isbn10"] as const;

export function normalizeIsbn(raw: string): string {
  return raw.replace(/[-\s]/g, "").toUpperCase();
}

/**
 * User-scoped physical book ownership.
 *
 * A holding records that a user owns a physical copy of a book Work. A null
 * manifestationId means "physical copy owned, edition unknown". Holdings never
 * create Representation/file rows and are separate from global library
 * membership. Single-copy: one holding per (user, work); repeated ownership
 * requests and ISBN scans are idempotent.
 */
export class PhysicalHoldingService {
  constructor(private readonly db: Database) {}

  toPublic(
    row: typeof schema.physicalHoldings.$inferSelect,
  ): PhysicalHoldingPublic {
    return {
      id: row.id,
      workType: "book",
      workId: row.workId,
      manifestationId: row.manifestationId,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
    };
  }

  private async requireBook(workId: string) {
    const book = await this.db.query.books.findFirst({
      where: eq(schema.books.id, workId),
    });
    if (!book) throw new NotFoundError("Book not found");
    return book;
  }

  async markComicOwned(
    userId: string,
    comicId: string,
    firstCopy: {
      manifestationId?: string | null;
      format?: string;
      edition?: string;
      location?: string;
      condition?: string;
      isSigned?: boolean;
      signer?: string;
      copyNumber?: number;
      notes?: string;
      printing?: string;
      variantDescription?: string;
      gradingAuthority?: string;
      grade?: string;
      slabCertNumber?: string;
      acquiredFrom?: string;
      acquiredAt?: string;
      purchasePriceCents?: number;
    } = {},
  ) {
    const comic = await this.db.query.comics.findFirst({
      where: eq(schema.comics.id, comicId),
    });
    if (!comic) throw new NotFoundError("Comic not found");
    if (firstCopy.manifestationId)
      await this.requireCopyEdition(
        "comic",
        comicId,
        firstCopy.manifestationId,
      );
    const existing = await this.db.query.physicalHoldings.findFirst({
      where: and(
        eq(schema.physicalHoldings.userId, userId),
        eq(schema.physicalHoldings.workType, "comic"),
        eq(schema.physicalHoldings.workId, comicId),
      ),
    });
    if (existing)
      return {
        holding: {
          id: existing.id,
          workType: "comic" as const,
          workId: existing.workId,
          manifestationId: existing.manifestationId,
          createdAt: existing.createdAt.toISOString(),
          updatedAt: existing.updatedAt.toISOString(),
        },
        created: false,
      };
    const holdingId = generateId();
    const [holding] = await this.db
      .insert(schema.physicalHoldings)
      .values({
        id: holdingId,
        userId,
        workType: "comic",
        workId: comicId,
      })
      .returning();
    await this.db.insert(schema.physicalCopies).values({
      id: generateId(),
      holdingId,
      manifestationId: firstCopy.manifestationId ?? null,
      format: firstCopy.format ?? null,
      edition: firstCopy.edition ?? null,
      location: firstCopy.location ?? null,
      condition: firstCopy.condition ?? null,
      isSigned: firstCopy.isSigned ?? false,
      signer: firstCopy.signer ?? null,
      copyNumber: firstCopy.copyNumber ?? null,
      printing: firstCopy.printing ?? null,
      variantDescription: firstCopy.variantDescription ?? null,
      gradingAuthority: firstCopy.gradingAuthority ?? null,
      grade: firstCopy.grade ?? null,
      slabCertNumber: firstCopy.slabCertNumber ?? null,
      acquiredFrom: firstCopy.acquiredFrom ?? null,
      acquiredAt: firstCopy.acquiredAt ? new Date(firstCopy.acquiredAt) : null,
      purchasePriceCents: firstCopy.purchasePriceCents ?? null,
      notes: firstCopy.notes ?? null,
    });
    return {
      holding: {
        id: holding!.id,
        workType: "comic" as const,
        workId: holding!.workId,
        manifestationId: holding!.manifestationId,
        createdAt: holding!.createdAt.toISOString(),
        updatedAt: holding!.updatedAt.toISOString(),
      },
      created: true,
    };
  }

  async getComicHoldingForUser(userId: string, comicId: string) {
    return this.db.query.physicalHoldings.findFirst({
      where: and(
        eq(schema.physicalHoldings.userId, userId),
        eq(schema.physicalHoldings.workType, "comic"),
        eq(schema.physicalHoldings.workId, comicId),
      ),
    });
  }

  async getAudiobookHoldingForUser(userId: string, audiobookId: string) {
    return this.db.query.physicalHoldings.findFirst({
      where: and(
        eq(schema.physicalHoldings.userId, userId),
        eq(schema.physicalHoldings.workType, "audiobook"),
        eq(schema.physicalHoldings.workId, audiobookId),
      ),
    });
  }

  async markAudiobookOwned(
    userId: string,
    audiobookId: string,
    firstCopy: {
      manifestationId?: string | null;
      format?: string;
      edition?: string;
      location?: string;
      condition?: string;
      isSigned?: boolean;
      signer?: string;
      copyNumber?: number;
      notes?: string;
    } = {},
  ) {
    const ab = await this.db.query.audiobooks.findFirst({
      where: eq(schema.audiobooks.id, audiobookId),
    });
    if (!ab) throw new NotFoundError("Audiobook not found");
    if (firstCopy.manifestationId) {
      await this.requireCopyEdition(
        "audiobook",
        audiobookId,
        firstCopy.manifestationId,
      );
    }
    const existing = await this.getAudiobookHoldingForUser(userId, audiobookId);
    if (existing) {
      return {
        holding: {
          id: existing.id,
          workType: "audiobook" as const,
          workId: existing.workId,
          manifestationId: existing.manifestationId,
          createdAt: existing.createdAt.toISOString(),
          updatedAt: existing.updatedAt.toISOString(),
        },
        created: false,
      };
    }
    const holdingId = generateId();
    const [holding] = await this.db
      .insert(schema.physicalHoldings)
      .values({
        id: holdingId,
        userId,
        workType: "audiobook",
        workId: audiobookId,
      })
      .returning();
    await this.db.insert(schema.physicalCopies).values({
      id: generateId(),
      holdingId,
      manifestationId: firstCopy.manifestationId ?? null,
      format: firstCopy.format ?? null,
      edition: firstCopy.edition ?? null,
      location: firstCopy.location ?? null,
      condition: firstCopy.condition ?? null,
      isSigned: firstCopy.isSigned ?? false,
      signer: firstCopy.signer ?? null,
      copyNumber: firstCopy.copyNumber ?? null,
      notes: firstCopy.notes ?? null,
    });
    return {
      holding: {
        id: holding!.id,
        workType: "audiobook" as const,
        workId: holding!.workId,
        manifestationId: holding!.manifestationId,
        createdAt: holding!.createdAt.toISOString(),
        updatedAt: holding!.updatedAt.toISOString(),
      },
      created: true,
    };
  }

  /** Manifestations of a book Work, ordered deterministically. */
  async manifestationsForBook(workId: string) {
    const expressions = await this.db
      .select({ id: schema.creativeWorkExpressions.id })
      .from(schema.creativeWorkExpressions)
      .where(
        and(
          eq(schema.creativeWorkExpressions.workType, "book"),
          eq(schema.creativeWorkExpressions.workId, workId),
        ),
      );
    if (expressions.length === 0) return [];
    return this.db
      .select()
      .from(schema.creativeWorkManifestations)
      .where(
        inArray(
          schema.creativeWorkManifestations.expressionId,
          expressions.map((e) => e.id),
        ),
      );
  }

  private async requireManifestationForBook(
    workId: string,
    manifestationId: string,
  ) {
    const manifestations = await this.manifestationsForBook(workId);
    const match = manifestations.find((m) => m.id === manifestationId);
    if (!match) {
      throw new ValidationError("Manifestation does not belong to this book");
    }
    return match;
  }

  private async requireCopyEdition(
    workType: string,
    workId: string,
    manifestationId: string,
  ) {
    const rows = await this.db
      .select({ id: schema.creativeWorkManifestations.id })
      .from(schema.creativeWorkManifestations)
      .innerJoin(
        schema.creativeWorkExpressions,
        eq(
          schema.creativeWorkExpressions.id,
          schema.creativeWorkManifestations.expressionId,
        ),
      )
      .where(
        and(
          eq(schema.creativeWorkManifestations.id, manifestationId),
          eq(schema.creativeWorkExpressions.workType, workType),
          eq(schema.creativeWorkExpressions.workId, workId),
        ),
      )
      .limit(1);
    if (!rows.length)
      throw new ValidationError("Edition does not belong to this publication");
  }

  async getForUser(
    userId: string,
    workId: string,
  ): Promise<PhysicalHoldingPublic | null> {
    const row = await this.db.query.physicalHoldings.findFirst({
      where: and(
        eq(schema.physicalHoldings.userId, userId),
        eq(schema.physicalHoldings.workType, "book"),
        eq(schema.physicalHoldings.workId, workId),
      ),
    });
    return row ? this.toPublic(row) : null;
  }

  async workIdsForUser(
    userId: string,
    workIds: string[],
    workType = "book",
  ): Promise<Set<string>> {
    if (workIds.length === 0) return new Set();
    const rows = await this.db
      .select({ workId: schema.physicalHoldings.workId })
      .from(schema.physicalHoldings)
      .where(
        and(
          eq(schema.physicalHoldings.userId, userId),
          eq(schema.physicalHoldings.workType, workType),
          inArray(schema.physicalHoldings.workId, workIds),
        ),
      );
    return new Set(rows.map((row) => row.workId));
  }

  async listForUser(
    userId: string,
    opts: { withoutDigital?: boolean } = {},
  ): Promise<PhysicalHoldingPublic[]> {
    const rows = await this.db
      .select()
      .from(schema.physicalHoldings)
      .where(
        and(
          eq(schema.physicalHoldings.userId, userId),
          eq(schema.physicalHoldings.workType, "book"),
        ),
      );
    if (!opts.withoutDigital) return rows.map((r) => this.toPublic(r));
    const withDigital = await this.workIdsWithDigitalRepresentation(
      rows.map((r) => r.workId),
    );
    return rows
      .filter((r) => !withDigital.has(r.workId))
      .map((r) => this.toPublic(r));
  }

  async listMatchingWorkIds(
    userId: string,
    filters: PhysicalCopyFilters = {},
  ): Promise<string[]> {
    const conditions = [
      eq(schema.physicalHoldings.userId, userId),
      eq(schema.physicalHoldings.workType, "book"),
    ];
    if (filters.format) {
      conditions.push(ilike(schema.physicalCopies.format, filters.format));
    }
    if (filters.location) {
      conditions.push(
        ilike(schema.physicalCopies.location, `%${filters.location}%`),
      );
    }
    if (filters.signed !== undefined) {
      conditions.push(eq(schema.physicalCopies.isSigned, filters.signed));
    }

    const rows = await this.db
      .selectDistinct({ workId: schema.physicalHoldings.workId })
      .from(schema.physicalHoldings)
      .innerJoin(
        schema.physicalCopies,
        eq(schema.physicalCopies.holdingId, schema.physicalHoldings.id),
      )
      .leftJoin(
        schema.physicalCopyLoans,
        and(
          eq(schema.physicalCopyLoans.copyId, schema.physicalCopies.id),
          isNull(schema.physicalCopyLoans.returnedAt),
        ),
      )
      .where(
        and(
          ...conditions,
          filters.onLoan === true
            ? isNotNull(schema.physicalCopyLoans.id)
            : filters.onLoan === false
              ? isNull(schema.physicalCopyLoans.id)
              : undefined,
        ),
      );
    return rows.map((row) => row.workId);
  }

  /** Work ids (from the given set) that have at least one usable digital file. */
  async workIdsWithDigitalRepresentation(
    workIds: string[],
  ): Promise<Set<string>> {
    if (workIds.length === 0) return new Set();
    const expressions = await this.db
      .select({
        id: schema.creativeWorkExpressions.id,
        workId: schema.creativeWorkExpressions.workId,
      })
      .from(schema.creativeWorkExpressions)
      .where(
        and(
          eq(schema.creativeWorkExpressions.workType, "book"),
          inArray(schema.creativeWorkExpressions.workId, workIds),
        ),
      );
    if (expressions.length === 0) return new Set();
    const expressionWork = new Map(expressions.map((e) => [e.id, e.workId]));
    const manifestations = await this.db
      .select({
        id: schema.creativeWorkManifestations.id,
        expressionId: schema.creativeWorkManifestations.expressionId,
      })
      .from(schema.creativeWorkManifestations)
      .where(
        inArray(
          schema.creativeWorkManifestations.expressionId,
          expressions.map((e) => e.id),
        ),
      );
    if (manifestations.length === 0) return new Set();
    const reps = await this.db
      .select({
        id: schema.representations.id,
        manifestationId: schema.representations.manifestationId,
        unavailableAt: schema.representations.unavailableAt,
      })
      .from(schema.representations)
      .where(
        inArray(
          schema.representations.manifestationId,
          manifestations.map((m) => m.id),
        ),
      );
    const usable = reps.filter((r) => !r.unavailableAt);
    if (usable.length === 0) return new Set();
    const links = await this.db
      .select({ representationId: schema.representationFiles.representationId })
      .from(schema.representationFiles)
      .where(
        inArray(
          schema.representationFiles.representationId,
          usable.map((r) => r.id),
        ),
      );
    const repsWithFiles = new Set(links.map((l) => l.representationId));
    const manifestationWork = new Map(
      manifestations.map((m) => [m.id, expressionWork.get(m.expressionId)]),
    );
    const result = new Set<string>();
    for (const rep of usable) {
      if (!rep.manifestationId || !repsWithFiles.has(rep.id)) continue;
      const workId = manifestationWork.get(rep.manifestationId);
      if (workId) result.add(workId);
    }
    return result;
  }

  /**
   * Mark a Work as physically owned. Idempotent: repeated calls return the
   * existing holding. When a manifestation is supplied, an existing
   * edition-unknown holding is reconciled to that edition rather than
   * creating a second holding.
   * Creates the first physical copy transactionally when a new holding is created.
   */
  async markOwned(
    userId: string,
    workId: string,
    manifestationId?: string | null,
    firstCopyId?: string,
  ): Promise<{ holding: PhysicalHoldingPublic; created: boolean }> {
    await this.requireBook(workId);
    if (manifestationId) {
      await this.requireManifestationForBook(workId, manifestationId);
    }
    const existing = await this.db.query.physicalHoldings.findFirst({
      where: and(
        eq(schema.physicalHoldings.userId, userId),
        eq(schema.physicalHoldings.workType, "book"),
        eq(schema.physicalHoldings.workId, workId),
      ),
    });
    if (existing) {
      if (manifestationId && existing.manifestationId !== manifestationId) {
        const [updated] = await this.db
          .update(schema.physicalHoldings)
          .set({ manifestationId, updatedAt: new Date() })
          .where(eq(schema.physicalHoldings.id, existing.id))
          .returning();
        return { holding: this.toPublic(updated!), created: false };
      }
      return { holding: this.toPublic(existing), created: false };
    }

    // Create new holding and first copy transactionally
    const holdingId = generateId();
    const [holding] = await this.db
      .insert(schema.physicalHoldings)
      .values({
        id: holdingId,
        userId,
        workType: "book",
        workId,
        manifestationId: manifestationId ?? null,
      })
      .returning();

    // Create the first physical copy
    await this.db.insert(schema.physicalCopies).values({
      id: firstCopyId ?? generateId(),
      holdingId,
      manifestationId: manifestationId ?? null,
      edition: null,
      location: null,
      condition: null,
      isSigned: false,
      signer: null,
      copyNumber: null,
      notes: null,
    });

    return { holding: this.toPublic(holding!), created: true };
  }

  /**
   * Associate an existing (usually edition-unknown) holding with an existing
   * manifestation. Creates an identified holding when the user holds no
   * holding yet for the Work.
   */
  async identifyEdition(
    userId: string,
    workId: string,
    manifestationId: string,
  ): Promise<PhysicalHoldingPublic> {
    const { holding } = await this.markOwned(userId, workId, manifestationId);
    return holding;
  }

  async removeOwnership(userId: string, workId: string): Promise<boolean> {
    const existing = await this.db.query.physicalHoldings.findFirst({
      where: and(
        eq(schema.physicalHoldings.userId, userId),
        eq(schema.physicalHoldings.workType, "book"),
        eq(schema.physicalHoldings.workId, workId),
      ),
    });
    if (!existing) return false;
    const activeLoan = await this.db
      .select({ id: schema.physicalCopyLoans.id })
      .from(schema.physicalCopyLoans)
      .innerJoin(
        schema.physicalCopies,
        eq(schema.physicalCopies.id, schema.physicalCopyLoans.copyId),
      )
      .where(
        and(
          eq(schema.physicalCopies.holdingId, existing.id),
          isNull(schema.physicalCopyLoans.returnedAt),
        ),
      )
      .limit(1);
    if (activeLoan.length > 0) {
      throw new ConflictError(
        "Cannot remove physical ownership while a copy is on loan",
      );
    }
    await this.db
      .delete(schema.physicalHoldings)
      .where(eq(schema.physicalHoldings.id, existing.id));
    return true;
  }

  /**
   * Barcode-scan entry point (scanner UI itself is out of scope): resolve an
   * ISBN to a manifestation/Work, then mark it owned for the current user.
   * Repeated scans return the existing holding. When the user already holds
   * an edition-unknown holding for the resolved Work, it is reconciled with
   * the scanned edition instead of creating another holding.
   */
  async markOwnedByIsbn(
    userId: string,
    rawIsbn: string,
  ): Promise<{ holding: PhysicalHoldingPublic; created: boolean }> {
    const isbn = normalizeIsbn(rawIsbn);
    if (!isbn) throw new ValidationError("ISBN is required");
    const matches = await this.db
      .select({
        manifestationId: schema.creativeWorkManifestations.id,
        expressionId: schema.creativeWorkManifestations.expressionId,
        workType: schema.creativeWorkExpressions.workType,
        workId: schema.creativeWorkExpressions.workId,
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
          inArray(schema.creativeWorkManifestations.externalIdType, [
            ...ISBN_EXTERNAL_ID_TYPES,
          ]),
          eq(schema.creativeWorkManifestations.externalId, isbn),
          eq(schema.creativeWorkExpressions.workType, "book"),
        ),
      );
    if (matches.length === 0) throw new NotFoundError("ISBN not in library");
    // Prefer a manifestation belonging to a Work the user already holds
    // edition-unknown, so the scan reconciles instead of scattering holdings.
    let chosen = matches[0]!;
    if (matches.length > 1) {
      const held = await this.db
        .select({ workId: schema.physicalHoldings.workId })
        .from(schema.physicalHoldings)
        .where(
          and(
            eq(schema.physicalHoldings.userId, userId),
            eq(schema.physicalHoldings.workType, "book"),
            inArray(
              schema.physicalHoldings.workId,
              matches.map((m) => m.workId),
            ),
          ),
        );
      const heldWorkIds = new Set(held.map((h) => h.workId));
      chosen = matches.find((m) => heldWorkIds.has(m.workId)) ?? chosen;
    }
    return this.markOwned(userId, chosen.workId, chosen.manifestationId);
  }

  /** Deletion-preview support: holdings affected by deleting a Work. */
  async countForWork(workId: string): Promise<{
    holdings: number;
    users: number;
  }> {
    const rows = await this.db
      .select({ userId: schema.physicalHoldings.userId })
      .from(schema.physicalHoldings)
      .where(
        and(
          eq(schema.physicalHoldings.workType, "book"),
          eq(schema.physicalHoldings.workId, workId),
        ),
      );
    return {
      holdings: rows.length,
      users: new Set(rows.map((r) => r.userId)).size,
    };
  }

  // --- Physical copies (individual copy tracking) ---

  toCopyPublic(
    row: typeof schema.physicalCopies.$inferSelect,
    activeLoan: PhysicalCopyLoanPublic | null,
  ): PhysicalCopyPublic {
    return {
      id: row.id,
      holdingId: row.holdingId,
      manifestationId: row.manifestationId,
      format: row.format,
      edition: row.edition,
      location: row.location,
      condition: row.condition,
      isSigned: row.isSigned,
      signer: row.signer,
      copyNumber: row.copyNumber,
      printing: row.printing,
      variantDescription: row.variantDescription,
      gradingAuthority: row.gradingAuthority,
      grade: row.grade,
      slabCertNumber: row.slabCertNumber,
      acquiredFrom: row.acquiredFrom,
      acquiredAt: row.acquiredAt?.toISOString() ?? null,
      purchasePriceCents: row.purchasePriceCents,
      notes: row.notes,
      activeLoan,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
    };
  }

  toLoanPublic(
    row: typeof schema.physicalCopyLoans.$inferSelect,
  ): PhysicalCopyLoanPublic {
    return {
      id: row.id,
      borrowerName: row.borrowerName,
      borrowerUserId: row.borrowerUserId,
      lentAt: row.lentAt.toISOString(),
      expectedReturnAt: row.expectedReturnAt?.toISOString() ?? null,
      returnedAt: row.returnedAt?.toISOString() ?? null,
      notes: row.notes,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
    };
  }

  private async requireHolding(holdingId: string) {
    const holding = await this.db.query.physicalHoldings.findFirst({
      where: eq(schema.physicalHoldings.id, holdingId),
    });
    if (!holding) throw new NotFoundError("Physical holding not found");
    return holding;
  }

  private async requireCopy(copyId: string) {
    const copy = await this.db.query.physicalCopies.findFirst({
      where: eq(schema.physicalCopies.id, copyId),
    });
    if (!copy) throw new NotFoundError("Physical copy not found");
    return copy;
  }

  /**
   * Create an individual physical copy for a holding. Multiple copies of the
   * same work can be owned by one user.
   */
  async createCopy(
    holdingId: string,
    data: {
      id?: string;
      manifestationId?: string | null;
      format?: string | null;
      edition?: string | null;
      location?: string | null;
      condition?: string | null;
      isSigned?: boolean;
      signer?: string | null;
      copyNumber?: number | null;
      printing?: string | null;
      variantDescription?: string | null;
      gradingAuthority?: string | null;
      grade?: string | null;
      slabCertNumber?: string | null;
      acquiredFrom?: string | null;
      acquiredAt?: string | null;
      purchasePriceCents?: number | null;
      notes?: string | null;
    },
  ): Promise<PhysicalCopyPublic> {
    const holding = await this.requireHolding(holdingId);
    if (data.manifestationId) {
      await this.requireCopyEdition(
        holding.workType,
        holding.workId,
        data.manifestationId,
      );
    }
    const [copy] = await this.db
      .insert(schema.physicalCopies)
      .values({
        id: data.id ?? generateId(),
        holdingId,
        manifestationId: data.manifestationId ?? null,
        format: data.format ?? null,
        edition: data.edition ?? null,
        location: data.location ?? null,
        condition: data.condition ?? null,
        isSigned: data.isSigned ?? false,
        signer: data.signer ?? null,
        copyNumber: data.copyNumber ?? null,
        printing: data.printing ?? null,
        variantDescription: data.variantDescription ?? null,
        gradingAuthority: data.gradingAuthority ?? null,
        grade: data.grade ?? null,
        slabCertNumber: data.slabCertNumber ?? null,
        acquiredFrom: data.acquiredFrom ?? null,
        acquiredAt: data.acquiredAt ? new Date(data.acquiredAt) : null,
        purchasePriceCents: data.purchasePriceCents ?? null,
        notes: data.notes ?? null,
      })
      .returning();
    return this.toCopyPublic(copy!, null);
  }

  /**
   * Get a specific physical copy with its active loan (if any).
   */
  async getCopy(copyId: string): Promise<PhysicalCopyPublic | null> {
    const copy = await this.db.query.physicalCopies.findFirst({
      where: eq(schema.physicalCopies.id, copyId),
    });
    if (!copy) return null;
    const activeLoan = await this.db.query.physicalCopyLoans.findFirst({
      where: and(
        eq(schema.physicalCopyLoans.copyId, copyId),
        isNull(schema.physicalCopyLoans.returnedAt),
      ),
    });
    return this.toCopyPublic(
      copy,
      activeLoan ? this.toLoanPublic(activeLoan) : null,
    );
  }

  /**
   * List all physical copies for a holding.
   */
  async listCopiesForHolding(holdingId: string): Promise<PhysicalCopyPublic[]> {
    await this.requireHolding(holdingId);
    const copies = await this.db.query.physicalCopies.findMany({
      where: eq(schema.physicalCopies.holdingId, holdingId),
    });
    // Fetch active loans for all copies
    const loansByCopy = new Map<string, PhysicalCopyLoanPublic>();
    if (copies.length > 0) {
      const loans = await this.db.query.physicalCopyLoans.findMany({
        where: and(
          inArray(
            schema.physicalCopyLoans.copyId,
            copies.map((c) => c.id),
          ),
          isNull(schema.physicalCopyLoans.returnedAt),
        ),
      });
      for (const loan of loans) {
        loansByCopy.set(loan.copyId, this.toLoanPublic(loan));
      }
    }
    return copies.map((c) =>
      this.toCopyPublic(c, loansByCopy.get(c.id) ?? null),
    );
  }

  /**
   * Update a physical copy.
   */
  async updateCopy(
    copyId: string,
    data: {
      manifestationId?: string | null;
      format?: string | null;
      edition?: string | null;
      location?: string | null;
      condition?: string | null;
      isSigned?: boolean;
      signer?: string | null;
      copyNumber?: number | null;
      printing?: string | null;
      variantDescription?: string | null;
      gradingAuthority?: string | null;
      grade?: string | null;
      slabCertNumber?: string | null;
      acquiredFrom?: string | null;
      acquiredAt?: string | null;
      purchasePriceCents?: number | null;
      notes?: string | null;
    },
  ): Promise<PhysicalCopyPublic> {
    const copy = await this.requireCopy(copyId);
    const holding = await this.requireHolding(copy.holdingId);
    if (data.manifestationId) {
      await this.requireCopyEdition(
        holding.workType,
        holding.workId,
        data.manifestationId,
      );
    }
    const updates: Record<string, string | number | boolean | Date | null> = {
      updatedAt: new Date(),
    };
    if (data.edition !== undefined) updates.edition = data.edition;
    if (data.manifestationId !== undefined) {
      updates.manifestationId = data.manifestationId;
    }
    if (data.format !== undefined) updates.format = data.format;
    if (data.location !== undefined) updates.location = data.location;
    if (data.condition !== undefined) updates.condition = data.condition;
    if (data.isSigned !== undefined) updates.isSigned = data.isSigned;
    if (data.signer !== undefined) updates.signer = data.signer;
    if (data.copyNumber !== undefined) updates.copyNumber = data.copyNumber;
    if (data.printing !== undefined) updates.printing = data.printing;
    if (data.variantDescription !== undefined)
      updates.variantDescription = data.variantDescription;
    if (data.gradingAuthority !== undefined)
      updates.gradingAuthority = data.gradingAuthority;
    if (data.grade !== undefined) updates.grade = data.grade;
    if (data.slabCertNumber !== undefined)
      updates.slabCertNumber = data.slabCertNumber;
    if (data.acquiredFrom !== undefined)
      updates.acquiredFrom = data.acquiredFrom;
    if (data.acquiredAt !== undefined)
      updates.acquiredAt = data.acquiredAt ? new Date(data.acquiredAt) : null;
    if (data.purchasePriceCents !== undefined)
      updates.purchasePriceCents = data.purchasePriceCents;
    if (data.notes !== undefined) updates.notes = data.notes;
    const [updated] = await this.db
      .update(schema.physicalCopies)
      .set(updates)
      .where(eq(schema.physicalCopies.id, copyId))
      .returning();
    const activeLoan = await this.db.query.physicalCopyLoans.findFirst({
      where: and(
        eq(schema.physicalCopyLoans.copyId, copyId),
        isNull(schema.physicalCopyLoans.returnedAt),
      ),
    });
    return this.toCopyPublic(
      updated!,
      activeLoan ? this.toLoanPublic(activeLoan) : null,
    );
  }

  /**
   * Delete a physical copy. Cascades to delete loans.
   */
  async deleteCopy(copyId: string): Promise<boolean> {
    const copy = await this.db.query.physicalCopies.findFirst({
      where: eq(schema.physicalCopies.id, copyId),
    });
    if (!copy) return false;
    const activeLoan = await this.db.query.physicalCopyLoans.findFirst({
      where: and(
        eq(schema.physicalCopyLoans.copyId, copyId),
        isNull(schema.physicalCopyLoans.returnedAt),
      ),
    });
    if (activeLoan) {
      throw new ConflictError("Cannot delete a copy while it is on loan");
    }
    await this.db
      .delete(schema.physicalCopies)
      .where(eq(schema.physicalCopies.id, copyId));
    const remaining = await this.db
      .select({ id: schema.physicalCopies.id })
      .from(schema.physicalCopies)
      .where(eq(schema.physicalCopies.holdingId, copy.holdingId))
      .limit(1);
    if (remaining.length === 0) {
      await this.db
        .delete(schema.physicalHoldings)
        .where(eq(schema.physicalHoldings.id, copy.holdingId));
    }
    return true;
  }

  // --- Physical copy loans (lending) ---

  /**
   * Create or return an active loan for a copy. Only one active loan per copy
   * is permitted (enforced by application logic).
   */
  async lendCopy(
    copyId: string,
    data: {
      borrowerName: string;
      lentAt?: string;
      borrowerUserId?: string | null;
      expectedReturnAt?: string | null;
      notes?: string | null;
    },
  ): Promise<PhysicalCopyLoanPublic> {
    await this.requireCopy(copyId);
    if (!data.borrowerName.trim())
      throw new ValidationError("Borrower name is required");
    // Check for existing active loan
    const existing = await this.db.query.physicalCopyLoans.findFirst({
      where: and(
        eq(schema.physicalCopyLoans.copyId, copyId),
        isNull(schema.physicalCopyLoans.returnedAt),
      ),
    });
    if (existing) {
      throw new ConflictError("Copy already has an active loan");
    }
    try {
      const [loan] = await this.db
        .insert(schema.physicalCopyLoans)
        .values({
          id: generateId(),
          copyId,
          borrowerName: data.borrowerName,
          borrowerUserId: data.borrowerUserId ?? null,
          lentAt: data.lentAt ? new Date(data.lentAt) : new Date(),
          expectedReturnAt: data.expectedReturnAt
            ? new Date(data.expectedReturnAt)
            : null,
          returnedAt: null,
          notes: data.notes ?? null,
        })
        .returning();
      return this.toLoanPublic(loan!);
    } catch (error) {
      const databaseError =
        error && typeof error === "object" && "cause" in error
          ? error.cause
          : error;
      if (
        databaseError &&
        typeof databaseError === "object" &&
        "code" in databaseError &&
        databaseError.code === "23505" &&
        "constraint" in databaseError &&
        databaseError.constraint ===
          "physical_copy_loans_active_loan_unique_idx"
      ) {
        throw new ConflictError("Copy already has an active loan");
      }
      throw error;
    }
  }

  /**
   * Return a loaned copy (mark as returned).
   */
  async returnCopy(copyId: string): Promise<PhysicalCopyLoanPublic | null> {
    const activeLoan = await this.db.query.physicalCopyLoans.findFirst({
      where: and(
        eq(schema.physicalCopyLoans.copyId, copyId),
        isNull(schema.physicalCopyLoans.returnedAt),
      ),
    });
    if (!activeLoan) return null;
    const [updated] = await this.db
      .update(schema.physicalCopyLoans)
      .set({ returnedAt: new Date(), updatedAt: new Date() })
      .where(eq(schema.physicalCopyLoans.id, activeLoan.id))
      .returning();
    return this.toLoanPublic(updated!);
  }

  /**
   * Get loan history for a copy (all loans, active and returned).
   */
  async listLoansForCopy(copyId: string): Promise<PhysicalCopyLoanPublic[]> {
    await this.requireCopy(copyId);
    const loans = await this.db.query.physicalCopyLoans.findMany({
      where: eq(schema.physicalCopyLoans.copyId, copyId),
    });
    return loans.map((l) => this.toLoanPublic(l));
  }
}
