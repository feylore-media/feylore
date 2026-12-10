import { and, eq, ilike, inArray, sql } from "drizzle-orm";
import type { Database } from "../../db/client.js";
import * as schema from "../../db/schema.js";
import { generateId } from "../../security/crypto.js";
import { ForbiddenError, NotFoundError } from "../../../shared/errors.js";
import { equivalentIsbns, normalizeBookIsbn } from "../../../shared/isbn.js";
import type {
  PhysicalCandidate,
  PhysicalRegistration,
} from "../../../shared/physical-registration.js";
import type { BooksService } from "./service.js";
import type { PhysicalHoldingService } from "./physical-holdings.js";
import type { MetadataService } from "../metadata/service.js";

/** Coordinates reference identity and personal copies through their existing owners. */
export class PhysicalRegistrationService {
  constructor(
    private db: Database,
    private books: BooksService,
    private holdings: PhysicalHoldingService,
    private metadata: MetadataService,
  ) {}

  async search(
    userId: string,
    input: {
      isbn?: string;
      title?: string;
      author?: string;
      providers: boolean;
    },
  ) {
    const ids = input.isbn ? equivalentIsbns(input.isbn) : [];
    const escaped = (value: string) => value.replace(/[\\%_]/g, "\\$&");
    const matches = await this.db
      .select({ id: schema.books.id, title: schema.books.title })
      .from(schema.books)
      .where(
        and(
          input.isbn
            ? sql`exists (select 1 from creative_work_expressions e join creative_work_manifestations m on m.expression_id=e.id where e.work_type='book' and e.work_id=${schema.books.id} and m.external_id_type in ('isbn','isbn10','isbn13') and upper(regexp_replace(m.external_id, '[-[:space:]]', '', 'g')) in (${sql.join(
                ids.map((id) => sql`${id}`),
                sql`, `,
              )}))`
            : ilike(schema.books.title, `%${escaped(input.title!)}%`),
          input.author
            ? sql`exists (select 1 from book_authors a where a.book_id=${schema.books.id} and a.name ilike ${`%${escaped(input.author)}%`})`
            : undefined,
        ),
      )
      .orderBy(schema.books.title, schema.books.id)
      .limit(30);
    const candidates: PhysicalCandidate[] = [];
    if (matches.length) {
      const workIds = matches.map((m) => m.id);
      const [authors, editions] = await Promise.all([
        this.db
          .select()
          .from(schema.bookAuthors)
          .where(inArray(schema.bookAuthors.bookId, workIds)),
        this.db
          .select({
            workId: schema.creativeWorkExpressions.workId,
            id: schema.creativeWorkManifestations.id,
            label: schema.creativeWorkManifestations.label,
            externalId: schema.creativeWorkManifestations.externalId,
          })
          .from(schema.creativeWorkExpressions)
          .innerJoin(
            schema.creativeWorkManifestations,
            eq(
              schema.creativeWorkManifestations.expressionId,
              schema.creativeWorkExpressions.id,
            ),
          )
          .where(
            and(
              eq(schema.creativeWorkExpressions.workType, "book"),
              inArray(schema.creativeWorkExpressions.workId, workIds),
            ),
          ),
      ]);
      for (const work of matches)
        candidates.push({
          workId: work.id,
          title: work.title,
          authors: authors
            .filter((a) => a.bookId === work.id)
            .map((a) => a.name),
          source: "local",
          manifestations: editions
            .filter((m) => m.workId === work.id)
            .map(({ id, label, externalId }) => ({ id, label, externalId })),
        });
    }
    // External lookups are an explicit second step; provider failures never block manual entry.
    const outcomes = input.providers
      ? await this.metadata.collectCandidates("books", {
          userId,
          priority: "interactive",
          lookupMethod: input.isbn ? "identifier" : "search",
          hints: {
            ...(input.isbn
              ? {
                  isbn13: equivalentIsbns(input.isbn)[0],
                  isbn10: equivalentIsbns(input.isbn)[1],
                }
              : {}),
            title: input.title,
            author: input.author,
            authors: input.author ? [input.author] : [],
          },
        })
      : [];
    for (const outcome of outcomes) {
      const payload = outcome.result?.payload;
      if (
        !payload ||
        typeof payload.title !== "string" ||
        !payload.title.trim()
      )
        continue;
      const rawIsbn =
        payload.isbn13 ??
        payload.isbn10 ??
        payload.$identity?.isbn13 ??
        payload.$identity?.isbn10;
      const isbn =
        typeof rawIsbn === "string" ? normalizeBookIsbn(rawIsbn) : null;
      candidates.push({
        title: payload.title.slice(0, 250),
        authors: Array.isArray(payload.authors)
          ? payload.authors
              .filter((a): a is string => typeof a === "string")
              .slice(0, 30)
              .map((a) => a.slice(0, 250))
          : [],
        source: outcome.providerKey,
        manifestations: [],
        ...(isbn ? { isbn } : {}),
        edition:
          typeof payload.publisher === "string"
            ? payload.publisher.slice(0, 250)
            : undefined,
      });
    }
    return {
      candidates,
      providers: outcomes.map((o) => ({
        source: o.providerKey,
        outcome: o.outcome,
      })),
    };
  }

  async locations(userId: string) {
    const rows = await this.db
      .selectDistinct({ location: schema.physicalCopies.location })
      .from(schema.physicalCopies)
      .innerJoin(
        schema.physicalHoldings,
        eq(schema.physicalCopies.holdingId, schema.physicalHoldings.id),
      )
      .where(
        and(
          eq(schema.physicalHoldings.userId, userId),
          sql`${schema.physicalCopies.location} is not null`,
        ),
      )
      .orderBy(schema.physicalCopies.location)
      .limit(100);
    return rows.map((r) => r.location!);
  }

  async register(
    userId: string,
    input: PhysicalRegistration,
    permissions: { reference: boolean; edition: boolean },
  ) {
    if (input.reference && !permissions.reference)
      throw new ForbiddenError(
        "Creating a reference requires media.reference.create",
      );
    if (input.newEdition && !permissions.edition)
      throw new ForbiddenError(
        "Creating shared edition metadata requires books.write",
      );
    // Serializes this user's registrations and rolls back identity, indexing, holding and copy together.
    return this.metadata.withSubjectWrite(
      "physical-registration",
      userId,
      async () => {
        const existing = await this.holdings.getCopy(input.copyId);
        if (existing) {
          const holding = await this.db.query.physicalHoldings.findFirst({
            where: eq(schema.physicalHoldings.id, existing.holdingId),
          });
          if (!holding || holding.userId !== userId)
            throw new NotFoundError("Physical copy not found");
          return {
            copy: existing,
            book: await this.books.getBook(holding.workId),
            created: false,
          };
        }
        const workId =
          input.workId ?? (await this.books.createBook(input.reference!));
        const book = await this.books.getBook(workId);
        let manifestationId = input.copy.manifestationId ?? null;
        if (input.newEdition) {
          const expressions =
            await this.db.query.creativeWorkExpressions.findMany({
              where: and(
                eq(schema.creativeWorkExpressions.workType, "book"),
                eq(schema.creativeWorkExpressions.workId, workId),
              ),
              limit: 2,
            });
          // Without expression evidence, never attach an edition to an arbitrary
          // translation/revision. An unspecified expression keeps WEM valid.
          let expressionId =
            expressions.length === 1 ? expressions[0]!.id : undefined;
          if (!expressionId) {
            expressionId = generateId();
            await this.db
              .insert(schema.creativeWorkExpressions)
              .values({ id: expressionId, workType: "book", workId });
          }
          manifestationId = generateId();
          await this.db.insert(schema.creativeWorkManifestations).values({
            id: manifestationId,
            expressionId,
            label: input.newEdition.label,
            externalIdType: input.newEdition.isbn
              ? input.newEdition.isbn.length === 13
                ? "isbn13"
                : "isbn10"
              : null,
            externalId: input.newEdition.isbn ?? null,
          });
        }
        const { holding, created } = await this.holdings.markOwned(
          userId,
          workId,
          manifestationId,
          input.copyId,
        );
        const details = { ...input.copy, manifestationId };
        let copy;
        if (created) {
          copy = await this.holdings.updateCopy(input.copyId, details);
        } else {
          copy = await this.holdings.createCopy(holding.id, {
            ...details,
            id: input.copyId,
          });
        }
        return { book, copy, created: true };
      },
    );
  }
}
