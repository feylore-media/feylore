import type pg from "pg";
import type { z } from "zod";
import type { Database } from "../../db/client.js";
import type {
  ttrpgPublicationsQuery,
  TtrpgPublication,
} from "../../../shared/ttrpg.js";

export interface TtrpgContextInput {
  userId: string;
  bookId: string;
  libraryId: string;
  resourceType?: string;
  metadata?: Record<string, unknown>;
}

/** Attach user/library TTRPG context to a canonical Book without duplicating Work identity. */
export async function attachTtrpgContext(
  client: Pick<pg.Pool, "query"> | pg.PoolClient,
  input: TtrpgContextInput,
): Promise<void> {
  const resourceType = input.resourceType ?? "publication";
  const metadata = input.metadata ?? { resourceType, tags: [] };
  await client.query(
    `INSERT INTO ttrpg_publication_contexts(user_id, book_id, library_id, resource_type, metadata)
     VALUES($1, $2, $3, $4, $5)
     ON CONFLICT(user_id, book_id, library_id) DO NOTHING`,
    [input.userId, input.bookId, input.libraryId, resourceType, metadata],
  );
}

export async function listTtrpgPublications(
  db: Database,
  userId: string,
  query: z.infer<typeof ttrpgPublicationsQuery>,
) {
  const rows = (
    await db.$client.query(
      `SELECT DISTINCT ON(b.id) b.id book_id, b.title, b.slug, b.cover_file_id, c.library_id, c.resource_type, c.metadata
       FROM ttrpg_publication_contexts c
       JOIN books b ON b.id = c.book_id
       JOIN library_memberships lm ON lm.target_type = 'book' AND lm.target_id = b.id AND lm.user_id = c.user_id
       WHERE c.user_id = $1
         AND ($2::uuid IS NULL OR c.library_id = $2)
         AND ($3::text IS NULL OR lower(c.metadata->>'system') = lower($3))
         AND ($4::text IS NULL OR c.resource_type = $4)
         AND ($5::text IS NULL OR b.title ILIKE '%' || $5 || '%')
         AND ($6::text IS NULL OR b.id > $6)
         AND ($8::text IS NULL OR lower(c.metadata->>'publisher') = lower($8))
         AND ($9::text IS NULL OR lower(c.metadata->>'edition') = lower($9))
       ORDER BY b.id, c.library_id
       LIMIT $7`,
      [
        userId,
        query.libraryId ?? null,
        query.system ?? null,
        query.resourceType ?? null,
        query.q ?? null,
        query.cursor ?? null,
        query.limit + 1,
        query.publisher ?? null,
        query.edition ?? null,
      ],
    )
  ).rows;
  return {
    items: rows.slice(0, query.limit).map(
      (r) =>
        ({
          bookId: r.book_id,
          libraryId: r.library_id,
          title: r.title,
          slug: r.slug,
          resourceType: r.resource_type,
          metadata: r.metadata,
          coverFileId: r.cover_file_id,
          href: `/books/${r.slug}`,
        }) satisfies TtrpgPublication,
    ),
    nextCursor:
      rows.length > query.limit ? rows[query.limit - 1].book_id : undefined,
  };
}
