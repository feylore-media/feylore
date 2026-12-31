import { and, asc, desc, eq, inArray } from "drizzle-orm";
import type { Database } from "../../db/client.js";
import * as schema from "../../db/schema.js";
import type {
  BookGenreSummary,
  BookListItem,
  BookListQuery,
  BookReadingAnalytics,
  BookSeriesActionBook,
  BookSeriesSummary,
} from "../../../shared/books.js";
import type { ReadingLocator } from "../../../shared/reading-progress.js";
import type { ReadingStatus } from "../../../shared/reading-history.js";

export interface PaginatedBooksResult {
  items: BookListItem[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
  nextCursor?: string;
  prevCursor?: string;
}

export interface SeriesListQueryInput {
  q?: string;
  status?:
    "all" | "in_progress" | "completed" | "unread" | "favorites" | "tracked";
  sort?: "name" | "bookCount" | "progress";
  order?: "asc" | "desc";
  cursor?: string;
  page?: number;
  limit?: number;
}

export interface GenresListQueryInput {
  q?: string;
  sort?: "name" | "count";
  order?: "asc" | "desc";
  page?: number;
  limit?: number;
}

function resolveOffsetAndPage(
  limit: number,
  page?: number,
  cursor?: string,
): { offset: number; currentPage: number } {
  if (page !== undefined && Number.isFinite(page) && page >= 1) {
    return { offset: (page - 1) * limit, currentPage: page };
  }
  if (cursor !== undefined && /^\d+$/.test(cursor)) {
    const offset = parseInt(cursor, 10);
    return { offset, currentPage: Math.floor(offset / limit) + 1 };
  }
  return { offset: 0, currentPage: 1 };
}

/**
 * Batched O(1)-query enrichment for a page of books (replaces ~10 N+1 queries per book).
 */
export async function enrichBookListItemsBatch(
  db: Database,
  bookRows: Array<typeof schema.books.$inferSelect>,
  userId: string,
  addedAtMap: Map<string, Date>,
): Promise<BookListItem[]> {
  if (bookRows.length === 0) return [];
  const bookIds = bookRows.map((b) => b.id);

  const [
    authorRows,
    genreRows,
    seriesRows,
    favoriteRows,
    ratingRows,
    readingRecordRows,
    progressRows,
    repRows,
    physicalRows,
  ] = await Promise.all([
    db
      .select({
        bookId: schema.bookAuthors.bookId,
        name: schema.bookAuthors.name,
        sortOrder: schema.bookAuthors.sortOrder,
      })
      .from(schema.bookAuthors)
      .where(inArray(schema.bookAuthors.bookId, bookIds))
      .orderBy(asc(schema.bookAuthors.sortOrder)),
    db
      .select({
        bookId: schema.bookGenres.bookId,
        name: schema.bookGenres.name,
      })
      .from(schema.bookGenres)
      .where(inArray(schema.bookGenres.bookId, bookIds))
      .orderBy(asc(schema.bookGenres.name)),
    db
      .select({
        bookId: schema.bookSeriesMembers.bookId,
        seriesId: schema.bookSeries.id,
        seriesName: schema.bookSeries.name,
        position: schema.bookSeriesMembers.position,
      })
      .from(schema.bookSeriesMembers)
      .innerJoin(
        schema.bookSeries,
        eq(schema.bookSeriesMembers.seriesId, schema.bookSeries.id),
      )
      .where(inArray(schema.bookSeriesMembers.bookId, bookIds)),
    db
      .select({ subjectId: schema.userFavorites.subjectId })
      .from(schema.userFavorites)
      .where(
        and(
          eq(schema.userFavorites.userId, userId),
          eq(schema.userFavorites.subjectType, "book"),
          inArray(schema.userFavorites.subjectId, bookIds),
        ),
      ),
    db
      .select({
        subjectId: schema.userRatings.subjectId,
        rating: schema.userRatings.rating,
      })
      .from(schema.userRatings)
      .where(
        and(
          eq(schema.userRatings.userId, userId),
          eq(schema.userRatings.subjectType, "book"),
          inArray(schema.userRatings.subjectId, bookIds),
        ),
      ),
    db
      .select({
        workId: schema.workConsumptionRecords.workId,
        status: schema.workConsumptionRecords.status,
      })
      .from(schema.workConsumptionRecords)
      .where(
        and(
          eq(schema.workConsumptionRecords.userId, userId),
          eq(schema.workConsumptionRecords.workType, "book"),
          inArray(schema.workConsumptionRecords.workId, bookIds),
        ),
      ),
    db
      .select({
        workId: schema.representationProgress.workId,
        locatorJson: schema.representationProgress.locatorJson,
        updatedAt: schema.representationProgress.updatedAt,
      })
      .from(schema.representationProgress)
      .where(
        and(
          eq(schema.representationProgress.userId, userId),
          eq(schema.representationProgress.workType, "book"),
          inArray(schema.representationProgress.workId, bookIds),
        ),
      )
      .orderBy(desc(schema.representationProgress.updatedAt)),
    db.$client.query<{
      book_id: string;
      format: string;
      unavailable: boolean;
      has_files: boolean;
    }>(
      `SELECT e.work_id AS book_id,
              r.format,
              (r.unavailable_at IS NOT NULL) AS unavailable,
              EXISTS(SELECT 1 FROM representation_files rf WHERE rf.representation_id = r.id) AS has_files
       FROM creative_work_expressions e
       JOIN creative_work_manifestations m ON m.expression_id = e.id
       JOIN representations r ON r.manifestation_id = m.id
       WHERE e.work_type = 'book'
         AND e.work_id = ANY($1::text[])
         AND r.status = 'active'`,
      [bookIds],
    ),
    db
      .select({ workId: schema.physicalHoldings.workId })
      .from(schema.physicalHoldings)
      .where(
        and(
          eq(schema.physicalHoldings.userId, userId),
          eq(schema.physicalHoldings.workType, "book"),
          inArray(schema.physicalHoldings.workId, bookIds),
        ),
      ),
  ]);

  const authorsByBook = new Map<string, string[]>();
  for (const r of authorRows) {
    const arr = authorsByBook.get(r.bookId) ?? [];
    arr.push(r.name);
    authorsByBook.set(r.bookId, arr);
  }

  const genresByBook = new Map<string, string[]>();
  for (const r of genreRows) {
    const arr = genresByBook.get(r.bookId) ?? [];
    arr.push(r.name);
    genresByBook.set(r.bookId, arr);
  }

  const seriesByBook = new Map<
    string,
    { id: string; name: string; position: number | null }
  >();
  for (const r of seriesRows) {
    if (!seriesByBook.has(r.bookId)) {
      seriesByBook.set(r.bookId, {
        id: r.seriesId,
        name: r.seriesName,
        position: r.position ?? null,
      });
    }
  }

  const favSet = new Set(favoriteRows.map((r) => r.subjectId));
  const ratingMap = new Map(ratingRows.map((r) => [r.subjectId, r.rating]));
  const statusMap = new Map(
    readingRecordRows.map((r) => [
      r.workId,
      (r.status === "completed"
        ? "finished"
        : r.status === "in_progress"
          ? "reading"
          : r.status === "planned"
            ? "to_read"
            : r.status) as ReadingStatus,
    ]),
  );
  const progressMap = new Map<string, ReadingLocator>();
  for (const r of progressRows) {
    if (!progressMap.has(r.workId) && r.locatorJson) {
      progressMap.set(r.workId, r.locatorJson as unknown as ReadingLocator);
    }
  }

  const formatsByBook = new Map<string, Set<string>>();
  const accessibleDigitalSet = new Set<string>();
  const unavailableRepSet = new Set<string>();
  for (const r of repRows.rows) {
    const set = formatsByBook.get(r.book_id) ?? new Set<string>();
    set.add(r.format);
    formatsByBook.set(r.book_id, set);
    if (!r.unavailable && r.has_files) {
      accessibleDigitalSet.add(r.book_id);
    } else if (r.unavailable) {
      unavailableRepSet.add(r.book_id);
    }
  }

  const physicalSet = new Set(physicalRows.map((r) => r.workId));

  return bookRows.map((book) => ({
    id: book.id,
    slug: book.slug,
    slugStatus: book.slugStatus as "pending" | "canonical",
    title: book.title,
    subtitle: book.subtitle,
    description: book.description,
    coverFileId: book.coverFileId,
    createdAt: book.createdAt.toISOString(),
    updatedAt: book.updatedAt.toISOString(),
    authors: authorsByBook.get(book.id) ?? [],
    genres: genresByBook.get(book.id) ?? [],
    series: seriesByBook.get(book.id) ?? null,
    favorite: favSet.has(book.id),
    rating: ratingMap.get(book.id) ?? null,
    progress: progressMap.get(book.id) ?? null,
    readingStatus: statusMap.get(book.id) ?? null,
    addedAt: addedAtMap.get(book.id)?.toISOString() ?? null,
    representationFormats: [...(formatsByBook.get(book.id) ?? [])],
    hasAccessibleDigital: accessibleDigitalSet.has(book.id),
    hasPhysicalCopy: physicalSet.has(book.id),
    hasUnavailableRepresentation: unavailableRepSet.has(book.id),
  }));
}

/**
 * SQL-backed filtering, sorting (including `sort=author` and deterministic `id` tie-breaking),
 * and numbered/cursor pagination for `GET /api/v1/books`.
 */
export async function listBooksSql(
  db: Database,
  userId: string,
  query: BookListQuery,
): Promise<PaginatedBooksResult> {
  const limit = Math.min(Math.max(query.limit ?? 50, 1), 100);
  const { offset, currentPage } = resolveOffsetAndPage(
    limit,
    query.page,
    query.cursor,
  );

  const legacyPhysicalOnly =
    query.physicalOwned === true || query.physicalWithoutDigital === true;
  const availability = legacyPhysicalOnly
    ? "physical-only"
    : (query.availability ?? "accessible-digital");

  const params: unknown[] = [userId];
  const pushParam = (val: unknown) => {
    params.push(val);
    return `$${params.length}`;
  };

  // Base digital-accessible predicate (active representation + linked representation_files)
  const hasDigitalSql = `EXISTS (
    SELECT 1 FROM creative_work_expressions e
    JOIN creative_work_manifestations m ON m.expression_id = e.id
    JOIN representations r ON r.manifestation_id = m.id
    JOIN representation_files rf ON rf.representation_id = r.id
    WHERE e.work_type = 'book' AND e.work_id = b.id
      AND r.status = 'active' AND r.unavailable_at IS NULL
  )`;

  const whereClauses: string[] = [];

  if (availability === "physical-only") {
    whereClauses.push(`ph.id IS NOT NULL`);
  } else if (availability === "all") {
    whereClauses.push(`(lm.target_id IS NOT NULL OR ph.id IS NOT NULL)`);
  } else if (availability === "accessible-digital-and-physical") {
    whereClauses.push(
      `((lm.target_id IS NOT NULL AND ${hasDigitalSql}) OR ph.id IS NOT NULL)`,
    );
  } else {
    // accessible-digital (default)
    whereClauses.push(`(lm.target_id IS NOT NULL AND ${hasDigitalSql})`);
  }

  // Physical sub-filters
  if (query.physicalOwned === false) {
    whereClauses.push(`ph.id IS NULL`);
  }
  if (query.physicalWithoutDigital === true) {
    whereClauses.push(`ph.id IS NOT NULL AND NOT ${hasDigitalSql}`);
  }
  if (
    query.physicalFormat !== undefined ||
    query.physicalLocation !== undefined ||
    query.onLoan !== undefined ||
    query.signed !== undefined
  ) {
    const copyPreds: string[] = [`pc.holding_id = ph.id`];
    if (query.physicalFormat !== undefined) {
      const p = pushParam(query.physicalFormat);
      copyPreds.push(`lower(pc.format) = lower(${p})`);
    }
    if (query.physicalLocation !== undefined) {
      const p = pushParam(`%${query.physicalLocation}%`);
      copyPreds.push(`pc.location ILIKE ${p}`);
    }
    if (query.signed !== undefined) {
      const p = pushParam(query.signed);
      copyPreds.push(`pc.is_signed = ${p}`);
    }
    if (query.onLoan === true) {
      copyPreds.push(
        `EXISTS (SELECT 1 FROM physical_copy_loans pcl WHERE pcl.copy_id = pc.id AND pcl.returned_at IS NULL)`,
      );
    } else if (query.onLoan === false) {
      copyPreds.push(
        `NOT EXISTS (SELECT 1 FROM physical_copy_loans pcl WHERE pcl.copy_id = pc.id AND pcl.returned_at IS NULL)`,
      );
    }
    whereClauses.push(
      `ph.id IS NOT NULL AND EXISTS (SELECT 1 FROM physical_copies pc WHERE ${copyPreds.join(" AND ")})`,
    );
  }

  // Full-text + ILIKE + catalog/personal tag search without 200-item cap
  if (query.q && query.q.trim().length > 0) {
    const trimmed = query.q.trim();
    const tokens = trimmed.split(/\s+/).filter(Boolean);
    const isTagsOnly =
      tokens.length > 0 && tokens.every((t) => t.startsWith("#"));
    if (isTagsOnly) {
      const labels = tokens
        .map((t) => t.slice(1).trim())
        .filter((l) => l.length > 0)
        .slice(0, 8);
      if (labels.length === 0) {
        whereClauses.push("FALSE");
      } else {
        for (const label of labels) {
          const pLabel = pushParam(label.toLowerCase());
          whereClauses.push(`(
            EXISTS (SELECT 1 FROM book_tags bt WHERE bt.book_id = b.id AND strpos(lower(bt.name), ${pLabel}) > 0)
            OR EXISTS (
              SELECT 1 FROM personal_tags pt
              WHERE pt.user_id = $1 AND pt.subject_type = 'book' AND pt.subject_id = b.id
                AND EXISTS (SELECT 1 FROM unnest(pt.tags) t WHERE strpos(lower(t), ${pLabel}) > 0)
            )
          )`);
        }
      }
    } else {
      const pRaw = pushParam(trimmed);
      const pLike = pushParam(`%${trimmed}%`);
      const pLower = pushParam(trimmed.toLowerCase());
      whereClauses.push(`(
        b.title ILIKE ${pLike}
        OR COALESCE(b.subtitle, '') ILIKE ${pLike}
        OR EXISTS (SELECT 1 FROM book_authors ba WHERE ba.book_id = b.id AND ba.name ILIKE ${pLike})
        OR EXISTS (SELECT 1 FROM book_genres bg WHERE bg.book_id = b.id AND bg.name ILIKE ${pLike})
        OR EXISTS (SELECT 1 FROM book_tags bt WHERE bt.book_id = b.id AND strpos(lower(bt.name), ${pLower}) > 0)
        OR EXISTS (
          SELECT 1 FROM personal_tags pt
          WHERE pt.user_id = $1 AND pt.subject_type = 'book' AND pt.subject_id = b.id
            AND EXISTS (SELECT 1 FROM unnest(pt.tags) t WHERE strpos(lower(t), ${pLower}) > 0)
        )
        OR EXISTS (
          SELECT 1 FROM book_series_members bsm
          JOIN book_series bs ON bs.id = bsm.series_id
          WHERE bsm.book_id = b.id AND bs.name ILIKE ${pLike}
        )
        OR EXISTS (
          SELECT 1 FROM search_documents sd
          WHERE sd.entity_type = 'book' AND sd.entity_id = b.id
            AND to_tsvector('english', COALESCE(sd.title, '') || ' ' || COALESCE(sd.body, ''))
                @@ plainto_tsquery('english', ${pRaw})
        )
      )`);
    }
  }

  if (query.author && query.author.trim().length > 0) {
    const p = pushParam(`%${query.author.trim()}%`);
    whereClauses.push(
      `EXISTS (SELECT 1 FROM book_authors ba WHERE ba.book_id = b.id AND ba.name ILIKE ${p})`,
    );
  }

  if (query.genre && query.genre.trim().length > 0) {
    const p = pushParam(`%${query.genre.trim()}%`);
    whereClauses.push(
      `EXISTS (SELECT 1 FROM book_genres bg WHERE bg.book_id = b.id AND bg.name ILIKE ${p})`,
    );
  }

  if (query.series) {
    const p = pushParam(query.series);
    whereClauses.push(
      `EXISTS (SELECT 1 FROM book_series_members bsm WHERE bsm.book_id = b.id AND bsm.series_id = ${p}::uuid)`,
    );
  }

  if (query.favorite === true) {
    whereClauses.push(
      `EXISTS (SELECT 1 FROM user_favorites uf WHERE uf.user_id = $1 AND uf.subject_type = 'book' AND uf.subject_id = b.id)`,
    );
  } else if (query.favorite === false) {
    whereClauses.push(
      `NOT EXISTS (SELECT 1 FROM user_favorites uf WHERE uf.user_id = $1 AND uf.subject_type = 'book' AND uf.subject_id = b.id)`,
    );
  }

  if (query.readingStatus) {
    if (query.readingStatus === "to_read") {
      whereClauses.push(`(wrr.status IS NULL OR wrr.status = 'to_read')`);
    } else {
      const p = pushParam(query.readingStatus);
      whereClauses.push(`wrr.status = ${p}`);
    }
  }

  if (query.view === "continue") {
    whereClauses.push(`(
      wrr.status IN ('in_progress', 'paused')
      OR (
        (wrr.status IS NULL OR wrr.status = 'planned')
        AND NOT EXISTS (
          SELECT 1 FROM consumption_occurrences co
          WHERE co.id = wrr.current_occurrence_id
            AND co.status IN ('completed', 'abandoned')
        )
        AND (
          EXISTS (SELECT 1 FROM representation_progress rp WHERE rp.user_id = $1 AND rp.work_type = 'book' AND rp.work_id = b.id)
        )
      )
    )`);
  }

  const dir = query.order === "desc" ? "DESC" : "ASC";
  let orderBySql: string;
  if (query.view === "continue") {
    orderBySql = `COALESCE(
      (SELECT MAX(rp.updated_at) FROM representation_progress rp WHERE rp.user_id = $1 AND rp.work_type = 'book' AND rp.work_id = b.id),
      wrr.updated_at,
      b.updated_at
    ) DESC, b.id ASC`;
  } else if (query.view === "recent") {
    orderBySql = `COALESCE(lm.added_at, ph.created_at, b.created_at) DESC, b.id DESC`;
  } else {
    const sortField = query.sort ?? "title";
    if (sortField === "author") {
      orderBySql = `COALESCE(
        (SELECT lower(COALESCE(p.sort_name, ba.name))
         FROM book_authors ba
         LEFT JOIN people p ON p.id = ba.people_id
         WHERE ba.book_id = b.id
         ORDER BY ba.sort_order ASC
         LIMIT 1),
        'zzzzzz'
      ) ${dir}, lower(b.title) ASC, b.id ${dir}`;
    } else if (sortField === "addedAt") {
      orderBySql = `COALESCE(lm.added_at, ph.created_at, b.created_at) ${dir}, b.id ${dir}`;
    } else if (sortField === "updatedAt") {
      orderBySql = `b.updated_at ${dir}, b.id ${dir}`;
    } else {
      orderBySql = `lower(b.title) ${dir}, b.id ${dir}`;
    }
  }

  const fromAndWhere = `
    FROM books b
    LEFT JOIN library_memberships lm
      ON lm.user_id = $1 AND lm.target_type = 'book' AND lm.target_id = b.id
    LEFT JOIN physical_holdings ph
      ON ph.user_id = $1 AND ph.work_type = 'book' AND ph.work_id = b.id
    LEFT JOIN work_consumption_records wrr
      ON wrr.user_id = $1 AND wrr.work_type = 'book' AND wrr.work_id = b.id
    WHERE ${whereClauses.join(" AND ")}
  `;

  const countResult = await db.$client.query<{ total: number }>(
    `SELECT count(*)::int AS total ${fromAndWhere}`,
    params,
  );
  const total = Number(countResult.rows[0]?.total ?? 0);
  const totalPages = total === 0 ? 0 : Math.ceil(total / limit);

  if (total === 0 || offset >= total) {
    return {
      items: [],
      total,
      page: currentPage,
      limit,
      totalPages,
      nextCursor: undefined,
      prevCursor: offset > 0 ? String(Math.max(0, offset - limit)) : undefined,
    };
  }

  const limitParam = pushParam(limit);
  const offsetParam = pushParam(offset);

  const pageRows = await db.$client.query<{
    id: string;
    slug: string;
    slug_status: string;
    title: string;
    subtitle: string | null;
    description: string | null;
    cover_file_id: string | null;
    created_at: Date;
    updated_at: Date;
    added_at: Date | null;
  }>(
    `SELECT b.id, b.slug, b.slug_status, b.title, b.subtitle, b.description,
            b.cover_file_id, b.created_at, b.updated_at, lm.added_at
     ${fromAndWhere}
     ORDER BY ${orderBySql}
     LIMIT ${limitParam} OFFSET ${offsetParam}`,
    params,
  );

  const addedAtMap = new Map<string, Date>();
  const books: Array<typeof schema.books.$inferSelect> = pageRows.rows.map(
    (r) => {
      if (r.added_at) addedAtMap.set(r.id, new Date(r.added_at));
      return {
        id: r.id,
        slug: r.slug,
        slugStatus: r.slug_status,
        title: r.title,
        subtitle: r.subtitle,
        description: r.description,
        coverFileId: r.cover_file_id,
        createdAt: new Date(r.created_at),
        updatedAt: new Date(r.updated_at),
      };
    },
  );

  const items = await enrichBookListItemsBatch(db, books, userId, addedAtMap);
  const hasMore = offset + items.length < total;

  return {
    items,
    total,
    page: currentPage,
    limit,
    totalPages,
    nextCursor: hasMore ? String(offset + limit) : undefined,
    prevCursor: offset > 0 ? String(Math.max(0, offset - limit)) : undefined,
  };
}

/**
 * User-scoped, SQL-paginated Series browsing with fanned cover IDs, authors,
 * authoritative known/accessible/owned/completed counts, Continue/Read Next pointers,
 * and independent favorite & release-tracking flags.
 */
export async function listSeriesSql(
  db: Database,
  userId: string,
  query: SeriesListQueryInput = {},
): Promise<{
  items: BookSeriesSummary[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
  nextCursor?: string;
  prevCursor?: string;
}> {
  const limit = Math.min(Math.max(query.limit ?? 24, 1), 100);
  const { offset, currentPage } = resolveOffsetAndPage(
    limit,
    query.page,
    query.cursor,
  );

  const params: unknown[] = [userId];
  const pushParam = (val: unknown) => {
    params.push(val);
    return `$${params.length}`;
  };

  const whereClauses: string[] = ["s_stats.accessible_count > 0"];

  if (query.q && query.q.trim().length > 0) {
    const pLike = pushParam(`%${query.q.trim()}%`);
    whereClauses.push(`(
      bs.name ILIKE ${pLike}
      OR EXISTS (
        SELECT 1 FROM book_series_members bsm2
        JOIN book_authors ba ON ba.book_id = bsm2.book_id
        WHERE bsm2.series_id = bs.id AND ba.name ILIKE ${pLike}
      )
    )`);
  }

  if (query.status === "completed") {
    whereClauses.push(
      "s_stats.accessible_count > 0 AND s_stats.completed_count >= s_stats.accessible_count",
    );
  } else if (query.status === "in_progress") {
    whereClauses.push(
      "(s_stats.reading_count > 0 OR (s_stats.completed_count > 0 AND s_stats.completed_count < s_stats.accessible_count))",
    );
  } else if (query.status === "unread") {
    whereClauses.push(
      "s_stats.completed_count = 0 AND s_stats.reading_count = 0",
    );
  } else if (query.status === "favorites") {
    whereClauses.push("s_stats.is_favorite = true");
  } else if (query.status === "tracked") {
    whereClauses.push("s_stats.is_tracked = true");
  }

  const dir = query.order === "desc" ? "DESC" : "ASC";
  let orderBySql = `lower(bs.name) ${dir}, bs.id ${dir}`;
  if (query.sort === "bookCount") {
    orderBySql = `s_stats.accessible_count ${dir}, lower(bs.name) ASC, bs.id ASC`;
  } else if (query.sort === "progress") {
    orderBySql = `(CASE WHEN s_stats.accessible_count > 0 THEN s_stats.completed_count::float / s_stats.accessible_count ELSE 0 END) ${dir}, lower(bs.name) ASC, bs.id ASC`;
  }

  const cteSql = `
    WITH s_stats AS (
      SELECT
        bsm.series_id,
        count(DISTINCT bsm.book_id)::int AS known_count,
        count(DISTINCT CASE WHEN lm.target_id IS NOT NULL OR ph.id IS NOT NULL THEN bsm.book_id END)::int AS accessible_count,
        count(DISTINCT CASE
          WHEN ph.id IS NOT NULL OR (
            lm.target_id IS NOT NULL AND EXISTS (
              SELECT 1 FROM creative_work_expressions e
              JOIN creative_work_manifestations m ON m.expression_id = e.id
              JOIN representations r ON r.manifestation_id = m.id
              JOIN representation_files rf ON rf.representation_id = r.id
              WHERE e.work_type = 'book' AND e.work_id = bsm.book_id AND r.status = 'active' AND r.unavailable_at IS NULL
            )
          ) THEN bsm.book_id END)::int AS owned_count,
        count(DISTINCT CASE WHEN (lm.target_id IS NOT NULL OR ph.id IS NOT NULL) AND wrr.status = 'completed' THEN bsm.book_id END)::int AS completed_count,
        count(DISTINCT CASE WHEN (lm.target_id IS NOT NULL OR ph.id IS NOT NULL) AND wrr.status = 'in_progress' THEN bsm.book_id END)::int AS reading_count,
        EXISTS(SELECT 1 FROM user_favorites uf WHERE uf.user_id = $1 AND uf.subject_type = 'book_series' AND uf.subject_id = bsm.series_id::text) AS is_favorite,
        EXISTS(SELECT 1 FROM user_release_tracks urt WHERE urt.user_id = $1 AND urt.subject_type = 'book_series' AND urt.subject_id = bsm.series_id::text) AS is_tracked
      FROM book_series_members bsm
      LEFT JOIN library_memberships lm ON lm.user_id = $1 AND lm.target_type = 'book' AND lm.target_id = bsm.book_id
      LEFT JOIN physical_holdings ph ON ph.user_id = $1 AND ph.work_type = 'book' AND ph.work_id = bsm.book_id
      LEFT JOIN work_consumption_records wrr ON wrr.user_id = $1 AND wrr.work_type = 'book' AND wrr.work_id = bsm.book_id
      GROUP BY bsm.series_id
    )
  `;

  const countRes = await db.$client.query<{ total: number }>(
    `${cteSql}
     SELECT count(*)::int AS total
     FROM book_series bs
     JOIN s_stats ON s_stats.series_id = bs.id
     WHERE ${whereClauses.join(" AND ")}`,
    params,
  );
  const total = Number(countRes.rows[0]?.total ?? 0);
  const totalPages = total === 0 ? 0 : Math.ceil(total / limit);

  if (total === 0 || offset >= total) {
    return {
      items: [],
      total,
      page: currentPage,
      limit,
      totalPages,
      nextCursor: undefined,
      prevCursor: offset > 0 ? String(Math.max(0, offset - limit)) : undefined,
    };
  }

  const limitParam = pushParam(limit);
  const offsetParam = pushParam(offset);

  const rows = await db.$client.query<{
    id: string;
    name: string;
    description: string | null;
    known_count: number;
    accessible_count: number;
    owned_count: number;
    completed_count: number;
    reading_count: number;
    is_favorite: boolean;
    is_tracked: boolean;
  }>(
    `${cteSql}
     SELECT bs.id, bs.name, bs.description,
            s_stats.known_count, s_stats.accessible_count, s_stats.owned_count,
            s_stats.completed_count, s_stats.reading_count,
            s_stats.is_favorite, s_stats.is_tracked
     FROM book_series bs
     JOIN s_stats ON s_stats.series_id = bs.id
     WHERE ${whereClauses.join(" AND ")}
     ORDER BY ${orderBySql}
     LIMIT ${limitParam} OFFSET ${offsetParam}`,
    params,
  );

  const seriesIds = rows.rows.map((r) => r.id);

  // Batched member details for just this page of series (covers, authors, continue/next pointers)
  const memberRes = await db.$client.query<{
    series_id: string;
    book_id: string;
    slug: string;
    title: string;
    cover_file_id: string | null;
    position: number | null;
    reading_status: string | null;
    progression: number | null;
    can_read: boolean;
  }>(
    `SELECT bsm.series_id, b.id AS book_id, b.slug, b.title, b.cover_file_id,
            bsm.position,
            CASE wrr.status
              WHEN 'completed' THEN 'finished'
              WHEN 'in_progress' THEN 'reading'
              WHEN 'planned' THEN 'to_read'
              ELSE wrr.status
            END AS reading_status,
            COALESCE((rp.locator_json->>'totalProgression')::float, (rp.locator_json->>'progression')::float) AS progression,
            EXISTS (
              SELECT 1 FROM creative_work_expressions e
              JOIN creative_work_manifestations m ON m.expression_id = e.id
              JOIN representations r ON r.manifestation_id = m.id
              JOIN representation_files rf ON rf.representation_id = r.id
              WHERE e.work_type = 'book' AND e.work_id = b.id AND r.format = 'epub' AND r.status = 'active' AND r.unavailable_at IS NULL
            ) AS can_read
     FROM book_series_members bsm
     JOIN books b ON b.id = bsm.book_id
     LEFT JOIN library_memberships lm ON lm.user_id = $1 AND lm.target_type = 'book' AND lm.target_id = b.id
     LEFT JOIN physical_holdings ph ON ph.user_id = $1 AND ph.work_type = 'book' AND ph.work_id = b.id
     LEFT JOIN work_consumption_records wrr ON wrr.user_id = $1 AND wrr.work_type = 'book' AND wrr.work_id = b.id
     LEFT JOIN LATERAL (
       SELECT COALESCE(native_provenance_json->'rawValue', locator_json) AS locator_json FROM representation_progress
       WHERE user_id = $1 AND work_type = 'book' AND work_id = b.id
       ORDER BY updated_at DESC LIMIT 1
     ) rp ON true
     WHERE bsm.series_id = ANY($2::uuid[])
       AND (lm.target_id IS NOT NULL OR ph.id IS NOT NULL)
     ORDER BY bsm.series_id, bsm.position ASC NULLS LAST, lower(b.title) ASC, b.id ASC`,
    [userId, seriesIds],
  );

  const authorRes = await db.$client.query<{
    series_id: string;
    name: string;
    people_slug: string | null;
  }>(
    `SELECT DISTINCT bsm.series_id, ba.name, p.slug AS people_slug
     FROM book_series_members bsm
     JOIN book_authors ba ON ba.book_id = bsm.book_id
     LEFT JOIN people p ON p.id = ba.people_id
     WHERE bsm.series_id = ANY($1::uuid[])
     ORDER BY bsm.series_id, ba.name ASC`,
    [seriesIds],
  );

  const membersBySeries = new Map<string, typeof memberRes.rows>();
  for (const m of memberRes.rows) {
    const arr = membersBySeries.get(m.series_id) ?? [];
    arr.push(m);
    membersBySeries.set(m.series_id, arr);
  }

  const authorsBySeries = new Map<
    string,
    Array<{ name: string; peopleSlug: string | null }>
  >();
  for (const a of authorRes.rows) {
    const arr = authorsBySeries.get(a.series_id) ?? [];
    if (!arr.some((x) => x.name === a.name)) {
      arr.push({ name: a.name, peopleSlug: a.people_slug });
    }
    authorsBySeries.set(a.series_id, arr);
  }

  const items: BookSeriesSummary[] = rows.rows.map((r) => {
    const members = membersBySeries.get(r.id) ?? [];
    const coverFileIds = members
      .map((m) => m.cover_file_id)
      .filter((id): id is string => Boolean(id))
      .slice(0, 5);

    const toActionBook = (
      m: (typeof members)[number],
    ): BookSeriesActionBook => ({
      id: m.book_id,
      slug: m.slug,
      title: m.title,
      coverFileId: m.cover_file_id,
      position: m.position,
      progressPercent:
        m.progression != null ? Math.round(m.progression * 100) : null,
      canReadInApp: m.can_read,
    });

    const readingMember = members.find((m) => m.reading_status === "reading");
    const nextUnreadMember = members.find(
      (m) =>
        m.reading_status !== "finished" &&
        m.reading_status !== "reading" &&
        m.reading_status !== "abandoned",
    );

    const completionPercent =
      r.accessible_count > 0
        ? Math.round((r.completed_count / r.accessible_count) * 100)
        : 0;

    return {
      id: r.id,
      name: r.name,
      description: r.description,
      authors: authorsBySeries.get(r.id) ?? [],
      coverFileIds,
      knownBooksCount: r.known_count,
      accessibleBooksCount: r.accessible_count,
      ownedBooksCount: r.owned_count,
      completedBooksCount: r.completed_count,
      readingBooksCount: r.reading_count,
      completionPercent,
      favorite: r.is_favorite,
      tracked: r.is_tracked,
      continueBook: readingMember ? toActionBook(readingMember) : null,
      nextBook: nextUnreadMember ? toActionBook(nextUnreadMember) : null,
    };
  });

  const hasMore = offset + items.length < total;
  return {
    items,
    total,
    page: currentPage,
    limit,
    totalPages,
    nextCursor: hasMore ? String(offset + limit) : undefined,
    prevCursor: offset > 0 ? String(Math.max(0, offset - limit)) : undefined,
  };
}

/**
 * User-scoped, SQL-paginated Genres directory (`GET /api/v1/books/genres`).
 */
export async function listGenresSql(
  db: Database,
  userId: string,
  query: GenresListQueryInput = {},
): Promise<{
  items: BookGenreSummary[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
  nextCursor?: string;
  prevCursor?: string;
}> {
  const limit = Math.min(Math.max(query.limit ?? 48, 1), 100);
  const { offset, currentPage } = resolveOffsetAndPage(limit, query.page);

  const params: unknown[] = [userId];
  let filterSql = "";
  if (query.q && query.q.trim()) {
    params.push(`%${query.q.trim()}%`);
    filterSql = `AND bg.name ILIKE $${params.length}`;
  }

  const dir = query.order === "asc" ? "ASC" : "DESC";
  const orderBy =
    query.sort === "name"
      ? `lower(g.name) ${dir}`
      : `g.book_count ${dir}, lower(g.name) ASC`;

  const cte = `
    WITH accessible AS (
      SELECT b.id, b.cover_file_id
      FROM books b
      WHERE EXISTS (SELECT 1 FROM library_memberships lm WHERE lm.user_id = $1 AND lm.target_type = 'book' AND lm.target_id = b.id)
         OR EXISTS (SELECT 1 FROM physical_holdings ph WHERE ph.user_id = $1 AND ph.work_type = 'book' AND ph.work_id = b.id)
    ),
    g AS (
      SELECT bg.name,
             count(DISTINCT bg.book_id)::int AS book_count,
             (array_remove(array_agg(DISTINCT a.cover_file_id), NULL))[1:4] AS cover_file_ids
      FROM book_genres bg
      JOIN accessible a ON a.id = bg.book_id
      WHERE 1=1 ${filterSql}
      GROUP BY bg.name
    )
  `;

  const countRes = await db.$client.query<{ total: number }>(
    `${cte} SELECT count(*)::int AS total FROM g`,
    params,
  );
  const total = Number(countRes.rows[0]?.total ?? 0);
  const totalPages = total === 0 ? 0 : Math.ceil(total / limit);

  if (total === 0 || offset >= total) {
    return {
      items: [],
      total,
      page: currentPage,
      limit,
      totalPages,
      nextCursor: undefined,
      prevCursor: offset > 0 ? String(Math.max(0, offset - limit)) : undefined,
    };
  }

  params.push(limit, offset);
  const rows = await db.$client.query<{
    name: string;
    book_count: number;
    cover_file_ids: string[] | null;
  }>(
    `${cte}
     SELECT g.name, g.book_count, g.cover_file_ids
     FROM g
     ORDER BY ${orderBy}
     LIMIT $${params.length - 1} OFFSET $${params.length}`,
    params,
  );

  const items: BookGenreSummary[] = rows.rows.map((r) => ({
    name: r.name,
    bookCount: r.book_count,
    coverFileIds: r.cover_file_ids ?? [],
  }));

  const hasMore = offset + items.length < total;
  return {
    items,
    total,
    page: currentPage,
    limit,
    totalPages,
    nextCursor: hasMore ? String(offset + limit) : undefined,
    prevCursor: offset > 0 ? String(Math.max(0, offset - limit)) : undefined,
  };
}

/**
 * Authoritative reading session analytics computed solely from real recorded
 * `reading_sessions` rows for this book (including historical retired representations).
 * Never fabricates unavailable metrics.
 */
export async function buildBookReadingAnalytics(
  db: Database,
  userId: string,
  bookId: string,
): Promise<BookReadingAnalytics> {
  const rows = await db.$client.query<{
    id: string;
    representation_id: string;
    format: string | null;
    rep_status: string | null;
    started_at: Date;
    ended_at: Date | null;
    active_duration: number;
    status: string;
    starting_locator_json: Record<string, unknown> | null;
    ending_locator_json: Record<string, unknown> | null;
  }>(
    `SELECT cs.id, COALESCE(cs.representation_id::text, '') AS representation_id, r.format, r.status AS rep_status,
            cs.started_at, cs.ended_at, COALESCE(cs.active_duration_seconds, 0) AS active_duration, cs.status,
            cs.starting_locator_json, cs.ending_locator_json
     FROM consumption_sessions cs
     LEFT JOIN representations r ON r.id = cs.representation_id
     WHERE cs.user_id = $1
       AND cs.work_type = 'book'
       AND cs.work_id = $2
       AND cs.dismissed_at IS NULL
       AND cs.merged_into_session_id IS NULL
     ORDER BY cs.started_at DESC
     LIMIT 100`,
    [userId, bookId],
  );

  const sessions = rows.rows;
  if (sessions.length === 0) {
    return {
      totalActiveSeconds: 0,
      qualifiedSessionsCount: 0,
      totalSessionsCount: 0,
      averageSessionSeconds: null,
      longestSessionSeconds: null,
      activeDaysCount: 0,
      firstSessionAt: null,
      lastSessionAt: null,
      sessions: [],
    };
  }

  let totalActiveSeconds = 0;
  let qualifiedSessionsCount = 0;
  let longestSessionSeconds = 0;
  const days = new Set<string>();

  for (const s of sessions) {
    const dur = Math.max(0, Number(s.active_duration ?? 0));
    totalActiveSeconds += dur;
    if (s.status === "qualified" || (s.status === "ended" && dur >= 60)) {
      qualifiedSessionsCount++;
    }
    if (dur > longestSessionSeconds) longestSessionSeconds = dur;
    days.add(new Date(s.started_at).toISOString().slice(0, 10));
  }

  const readProg = (loc: Record<string, unknown> | null): number | null => {
    if (!loc) return null;
    const raw =
      typeof loc.totalProgression === "number"
        ? loc.totalProgression
        : typeof loc.progression === "number"
          ? loc.progression
          : null;
    return raw;
  };

  return {
    totalActiveSeconds,
    qualifiedSessionsCount,
    totalSessionsCount: sessions.length,
    averageSessionSeconds: Math.round(totalActiveSeconds / sessions.length),
    longestSessionSeconds,
    activeDaysCount: days.size,
    firstSessionAt: new Date(
      sessions[sessions.length - 1]!.started_at,
    ).toISOString(),
    lastSessionAt: new Date(sessions[0]!.started_at).toISOString(),
    sessions: sessions.map((s) => ({
      id: s.id,
      representationId: s.representation_id,
      representationFormat: s.format,
      representationStatus: s.rep_status,
      startedAt: new Date(s.started_at).toISOString(),
      endedAt: s.ended_at ? new Date(s.ended_at).toISOString() : null,
      activeDuration: Number(s.active_duration ?? 0),
      status: s.status,
      startProgression: readProg(s.starting_locator_json),
      endProgression: readProg(s.ending_locator_json),
    })),
  };
}
