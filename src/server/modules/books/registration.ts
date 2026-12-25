import { randomUUID } from "node:crypto";
import { drizzle } from "drizzle-orm/node-postgres";
import type { Database } from "../../db/client.js";
import * as schema from "../../db/schema.js";
import type { FileService } from "../files/service.js";
import { PostgresSearchIndex } from "../search/index.js";
import {
  allocateBookCanonicalSlug,
  generateUniqueBookId,
  pendingBookIdentity,
} from "./identity.js";
import { IdentityReviewError } from "../media-extraction/errors.js";
import {
  attachCoverIfUnprotected,
  identityLockKey,
  isbnKey,
  normIdentity,
  upsertFileRow,
  type FileRecordInput,
} from "../intake/identity-utils.js";
import { attachTtrpgContext } from "../ttrpg/service.js";
import type { IntakeDuplicateHandling } from "../../../shared/intake.js";

export interface BookRegistrationInput {
  userId: string;
  libraryId: string;
  module: "books" | "comics" | "ttrpg";
  format: string;
  file: FileRecordInput;
  metadata: {
    title: string;
    subtitle?: string;
    description?: string;
    authors: string[];
    subjects?: string[];
    language?: string;
    publisher?: string;
    series?: string;
    seriesNumber?: string | number;
    identifiers?: Array<{ scheme?: string; value: string }>;
  };
  coverBytes?: { buffer: Buffer; mediaType: string };
  duplicateHandling: IntakeDuplicateHandling;
  ttrpgMetadata?: {
    resourceType?: string;
    system?: string;
    publisher?: string;
    edition?: string;
    tags?: string[];
  };
}

export interface BookRegistrationResult {
  decision: "registered" | "edition" | "duplicate";
  workType: "book";
  workId: string;
  expressionId: string;
  manifestationId: string;
  representationId: string;
  fileId: string;
  title: string;
}

/** Domain-owned Book / Comic / TTRPG registration (zero ingestion-table dependencies). */
export async function registerBookFile(
  db: Database,
  files: FileService,
  input: BookRegistrationInput,
): Promise<BookRegistrationResult> {
  const client = await db.$client.connect();
  try {
    await client.query("BEGIN");
    const lockKey = identityLockKey(input.userId, {
      title: input.metadata.title,
      authors: input.metadata.authors,
      identifiers: input.metadata.identifiers,
    });
    await client.query(
      "SELECT pg_advisory_xact_lock(hashtextextended($1, 0))",
      [lockKey],
    );

    const txDb = drizzle(client, { schema }) as unknown as Database;
    const isbn = isbnKey({
      title: input.metadata.title,
      authors: input.metadata.authors,
      identifiers: input.metadata.identifiers,
    });
    const normTitle = normIdentity(input.metadata.title);
    const domainModule = input.module === "comics" ? "comics" : "books";

    const candidates = (
      await client.query<{
        work_id: string;
        title: string;
        expression_id: string;
        manifestation_id: string;
        external_id: string | null;
        external_id_type: string | null;
        representation_id: string;
        file_id: string;
        checksum: string | null;
        authors: string[];
      }>(
        `SELECT b.id work_id, b.title, e.id expression_id, m.id manifestation_id,
                m.external_id, m.external_id_type, r.id representation_id, f.id file_id, f.checksum,
                coalesce((SELECT jsonb_agg(a.name ORDER BY a.sort_order) FROM book_authors a WHERE a.book_id = b.id), '[]') authors
         FROM library_memberships lm
         JOIN books b ON lm.target_type = 'book' AND lm.target_id = b.id
         JOIN creative_work_expressions e ON e.work_type = 'book' AND e.work_id = b.id
         JOIN creative_work_manifestations m ON m.expression_id = e.id
         JOIN representations r ON r.manifestation_id = m.id AND r.domain_module IN ('books', 'comics')
         JOIN representation_files rf ON rf.representation_id = r.id
         JOIN files f ON f.id = rf.file_id
         WHERE lm.user_id = $1
           AND ($2::text IS NOT NULL AND f.checksum = $2
                OR ($3::text IS NOT NULL AND m.external_id_type = 'isbn' AND m.external_id = $3)
                OR lower(trim(b.title)) = $4)
         ORDER BY b.id, m.id, f.id
         LIMIT 101`,
        [input.userId, input.file.checksum || null, isbn ?? null, normTitle],
      )
    ).rows;

    if (candidates.length > 100) {
      throw new IdentityReviewError("Identity candidate limit requires review");
    }

    const sameMetadata = (row: { title: string; authors: string[] }) =>
      normIdentity(row.title) === normTitle &&
      JSON.stringify((row.authors ?? []).map(normIdentity).sort()) ===
        JSON.stringify(input.metadata.authors.map(normIdentity).sort());

    const exact = input.file.checksum
      ? candidates.filter((r) => r.checksum === input.file.checksum)
      : [];
    const strong = isbn
      ? candidates.filter(
          (r) => r.external_id_type === "isbn" && r.external_id === isbn,
        )
      : [];

    if (
      new Set(exact.map((r) => r.work_id)).size > 1 ||
      new Set(strong.map((r) => r.work_id)).size > 1
    ) {
      throw new IdentityReviewError("Conflicting canonical identities");
    }

    const matched = exact[0] ?? strong[0];
    if (matched) {
      if (exact.length && input.duplicateHandling === "review") {
        throw new IdentityReviewError("Exact duplicate requires review");
      }
      if (strong.length && !exact.length && !sameMetadata(matched)) {
        throw new IdentityReviewError(
          "Identifier conflicts with embedded metadata",
        );
      }
      if (exact.length && input.duplicateHandling !== "keep") {
        if (input.module === "ttrpg") {
          await attachTtrpgContext(client, {
            userId: input.userId,
            bookId: matched.work_id,
            libraryId: input.libraryId,
            resourceType: input.ttrpgMetadata?.resourceType,
            metadata: input.ttrpgMetadata,
          });
        }
        await client.query("COMMIT");
        return {
          decision: "duplicate",
          workType: "book",
          workId: matched.work_id,
          expressionId: matched.expression_id,
          manifestationId: matched.manifestation_id,
          representationId: matched.representation_id,
          fileId: matched.file_id,
          title: matched.title,
        };
      }
    } else if (
      candidates.some(
        (r) =>
          sameMetadata(r) &&
          (!isbn || !r.external_id || r.external_id_type !== "isbn"),
      )
    ) {
      throw new IdentityReviewError("Probable identity requires review");
    }

    // Check owned physical holdings for bibliographic Work reuse
    let physicalWorkId: string | undefined;
    if (!matched && input.metadata.authors.length > 0) {
      const physical = (
        await client.query<{
          work_id: string;
          title: string;
          authors: string[];
        }>(
          `SELECT b.id work_id, b.title,
                  coalesce((SELECT jsonb_agg(a.name ORDER BY a.sort_order) FROM book_authors a WHERE a.book_id = b.id), '[]') authors
           FROM books b
           JOIN physical_holdings h ON h.work_id = b.id AND h.work_type = 'book'
           WHERE h.user_id = $1 AND lower(trim(b.title)) = $2
           ORDER BY b.id
           LIMIT 31`,
          [input.userId, normTitle],
        )
      ).rows;
      if (physical.length > 30) {
        throw new IdentityReviewError(
          "Physical identity candidate limit requires review",
        );
      }
      const matches = physical.filter(sameMetadata);
      if (matches.length > 1) {
        throw new IdentityReviewError(
          "Ambiguous physical Work identity requires review",
        );
      }
      physicalWorkId = matches[0]?.work_id;
    }

    const fileId = await upsertFileRow(client, input.file);
    let bookId = matched?.work_id ?? physicalWorkId;
    const isNewWork = !bookId;

    if (!bookId) {
      bookId = await generateUniqueBookId(txDb);
      const pending = pendingBookIdentity(bookId);
      const slug =
        (await allocateBookCanonicalSlug(txDb, input.metadata.title).catch(
          () => null,
        )) ?? pending.slug;
      await txDb.insert(schema.books).values({
        id: bookId,
        slug,
        slugStatus: slug === pending.slug ? "pending" : "canonical",
        title: input.metadata.title,
        subtitle: input.metadata.subtitle ?? null,
        description: input.metadata.description ?? null,
      });

      for (const [sortOrder, name] of input.metadata.authors.entries()) {
        const trimmed = name.trim();
        if (!trimmed) continue;
        await txDb.insert(schema.bookAuthors).values({
          id: randomUUID(),
          bookId,
          name: trimmed,
          sortOrder,
        });
      }

      for (const subject of input.metadata.subjects ?? []) {
        const trimmed = subject.trim();
        if (!trimmed) continue;
        await txDb
          .insert(schema.bookGenres)
          .values({ id: randomUUID(), bookId, name: trimmed })
          .onConflictDoNothing();
      }

      if (input.metadata.series) {
        const existingSeries = (
          await client.query<{ id: string }>(
            "SELECT id FROM book_series WHERE lower(trim(name)) = $1 LIMIT 1",
            [normIdentity(input.metadata.series)],
          )
        ).rows[0];
        const seriesId = existingSeries?.id ?? randomUUID();
        if (!existingSeries) {
          await txDb.insert(schema.bookSeries).values({
            id: seriesId,
            name: input.metadata.series.trim(),
          });
        }
        const pos =
          input.metadata.seriesNumber !== undefined
            ? Number.parseInt(String(input.metadata.seriesNumber), 10)
            : NaN;
        await txDb
          .insert(schema.bookSeriesMembers)
          .values({
            id: randomUUID(),
            seriesId,
            bookId,
            position: Number.isFinite(pos) ? pos : null,
          })
          .onConflictDoNothing();
      }
    }

    const expressionId =
      matched?.expression_id ??
      (
        await client.query<{ id: string }>(
          "SELECT id FROM creative_work_expressions WHERE work_type = 'book' AND work_id = $1 ORDER BY id LIMIT 1",
          [bookId],
        )
      ).rows[0]?.id ??
      randomUUID();

    if (!matched?.expression_id) {
      await txDb
        .insert(schema.creativeWorkExpressions)
        .values({
          id: expressionId,
          workType: "book",
          workId: bookId,
          label: input.metadata.language ?? null,
        })
        .onConflictDoNothing();
    }

    const manifestationId = randomUUID();
    await txDb.insert(schema.creativeWorkManifestations).values({
      id: manifestationId,
      expressionId,
      externalIdType: isbn ? "isbn" : null,
      externalId: isbn ?? null,
    });

    if (isbn) {
      await txDb
        .insert(schema.creativeWorkIdentifiers)
        .values({
          id: randomUUID(),
          subjectType: "book",
          subjectId: bookId,
          identifierType: "isbn",
          value: isbn,
          source: "embedded",
        })
        .onConflictDoNothing();
    }

    const representationId = randomUUID();
    await txDb.insert(schema.representations).values({
      id: representationId,
      manifestationId,
      format: input.format,
      domainModule,
    });

    await txDb.insert(schema.representationFiles).values({
      representationId,
      fileId,
      role: "primary",
      sortOrder: 0,
    });

    await txDb
      .insert(schema.libraryMemberships)
      .values({
        userId: input.userId,
        targetType: "book",
        targetId: bookId,
      })
      .onConflictDoNothing();

    if (input.module === "ttrpg") {
      await attachTtrpgContext(client, {
        userId: input.userId,
        bookId,
        libraryId: input.libraryId,
        resourceType: input.ttrpgMetadata?.resourceType,
        metadata: input.ttrpgMetadata,
      });
    }

    if (isNewWork) {
      await new PostgresSearchIndex(txDb).upsert({
        entityType: "book",
        entityId: bookId,
        title: input.metadata.title,
        body: [
          input.metadata.subtitle,
          input.metadata.description,
          ...input.metadata.authors,
          ...(input.metadata.subjects ?? []),
        ]
          .filter(Boolean)
          .join(" "),
      });
    }

    await client.query("COMMIT");

    // Store embedded cover outside the main identity lock if unprotected
    if (input.coverBytes) {
      const coverClient = await db.$client.connect();
      try {
        await attachCoverIfUnprotected(coverClient, files, {
          table: "books",
          subjectType: "book",
          workId: bookId,
          representationId,
          coverBytes: input.coverBytes,
        });
      } catch {
        // Non-fatal: cover failure never invalidates registration
      } finally {
        coverClient.release();
      }
    }

    return {
      decision: isNewWork ? "registered" : "edition",
      workType: "book",
      workId: bookId,
      expressionId,
      manifestationId,
      representationId,
      fileId,
      title: input.metadata.title,
    };
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}
