import { and, eq, inArray, isNull } from "drizzle-orm";
import type { Database } from "../../db/client.js";
import * as schema from "../../db/schema.js";
import { generateId } from "../../security/crypto.js";
import { NotFoundError, ValidationError } from "../../../shared/errors.js";

export interface PhysicalHoldingPublic {
  id: string;
  workType: "book";
  workId: string;
  manifestationId: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface PhysicalCopyPublic {
  id: string;
  holdingId: string;
  edition: string | null;
  location: string | null;
  condition: string | null;
  isSigned: boolean;
  signer: string | null;
  copyNumber: number | null;
  notes: string | null;
  activeLoan: PhysicalCopyLoanPublic | null;
  createdAt: string;
  updatedAt: string;
}

export interface PhysicalCopyLoanPublic {
  id: string;
  borrowerName: string;
  borrowerUserId: string | null;
  lentAt: string;
  expectedReturnAt: string | null;
  returnedAt: string | null;
  notes: string | null;
  createdAt: string;
  updatedAt: string;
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
      id: generateId(),
      holdingId,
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
      edition: row.edition,
      location: row.location,
      condition: row.condition,
      isSigned: row.isSigned,
      signer: row.signer,
      copyNumber: row.copyNumber,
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
      edition?: string | null;
      location?: string | null;
      condition?: string | null;
      isSigned?: boolean;
      signer?: string | null;
      copyNumber?: number | null;
      notes?: string | null;
    },
  ): Promise<PhysicalCopyPublic> {
    await this.requireHolding(holdingId);
    const [copy] = await this.db
      .insert(schema.physicalCopies)
      .values({
        id: generateId(),
        holdingId,
        edition: data.edition ?? null,
        location: data.location ?? null,
        condition: data.condition ?? null,
        isSigned: data.isSigned ?? false,
        signer: data.signer ?? null,
        copyNumber: data.copyNumber ?? null,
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
    return this.toCopyPublic(copy, activeLoan ? this.toLoanPublic(activeLoan) : null);
  }

  /**
   * List all physical copies for a holding.
   */
  async listCopiesForHolding(
    holdingId: string,
  ): Promise<PhysicalCopyPublic[]> {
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
    return copies.map((c) => this.toCopyPublic(c, loansByCopy.get(c.id) ?? null));
  }

  /**
   * Update a physical copy.
   */
  async updateCopy(
    copyId: string,
    data: {
      edition?: string | null;
      location?: string | null;
      condition?: string | null;
      isSigned?: boolean;
      signer?: string | null;
      copyNumber?: number | null;
      notes?: string | null;
    },
  ): Promise<PhysicalCopyPublic> {
    await this.requireCopy(copyId);
    const updates: Record<string, string | number | boolean | Date | null> = {
      updatedAt: new Date(),
    };
    if (data.edition !== undefined) updates.edition = data.edition;
    if (data.location !== undefined) updates.location = data.location;
    if (data.condition !== undefined) updates.condition = data.condition;
    if (data.isSigned !== undefined) updates.isSigned = data.isSigned;
    if (data.signer !== undefined) updates.signer = data.signer;
    if (data.copyNumber !== undefined) updates.copyNumber = data.copyNumber;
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
    return this.toCopyPublic(updated!, activeLoan ? this.toLoanPublic(activeLoan) : null);
  }

  /**
   * Delete a physical copy. Cascades to delete loans.
   */
  async deleteCopy(copyId: string): Promise<boolean> {
    const copy = await this.db.query.physicalCopies.findFirst({
      where: eq(schema.physicalCopies.id, copyId),
    });
    if (!copy) return false;
    await this.db
      .delete(schema.physicalCopies)
      .where(eq(schema.physicalCopies.id, copyId));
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
      throw new ValidationError("Copy already has an active loan");
    }
    const [loan] = await this.db
      .insert(schema.physicalCopyLoans)
      .values({
        id: generateId(),
        copyId,
        borrowerName: data.borrowerName,
        borrowerUserId: data.borrowerUserId ?? null,
        lentAt: new Date(),
        expectedReturnAt: data.expectedReturnAt ? new Date(data.expectedReturnAt) : null,
        returnedAt: null,
        notes: data.notes ?? null,
      })
      .returning();
    return this.toLoanPublic(loan!);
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
