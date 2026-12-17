import fs from "node:fs/promises";
import path from "node:path";
import { performance } from "node:perf_hooks";
import { createDb, createPool } from "../../src/server/db/client.js";
import { applyStartupMigrations } from "../../src/server/db/startup-migrations.js";
import { initializeSystemRecords } from "../../src/server/db/system-seed.js";
import { generateId } from "../../src/server/security/crypto.js";
import {
  listBooksSql,
  listGenresSql,
  listSeriesSql,
} from "../../src/server/modules/books/queries.js";

const DATABASE_URL =
  process.env.BENCH_DATABASE_URL ??
  "postgresql://feylore:feylore@127.0.0.1:55432/feylore_books_bench";
const TOTAL_BOOKS = Number(process.env.BENCH_TOTAL_BOOKS ?? "100000");
const OUT_FILE = path.resolve(
  "docs/completed/books-module-acceptance/benchmark-100k.json",
);

async function measure<T>(
  fn: () => Promise<T>,
  runs = 5,
): Promise<{
  p50Ms: number;
  p95Ms: number;
  minMs: number;
  maxMs: number;
  sample: T;
}> {
  const times: number[] = [];
  let sample!: T;
  for (let i = 0; i < runs; i++) {
    const start = performance.now();
    sample = await fn();
    times.push(performance.now() - start);
  }
  times.sort((a, b) => a - b);
  return {
    p50Ms: Number(times[Math.floor(times.length * 0.5)]!.toFixed(2)),
    p95Ms: Number(
      times[
        Math.min(times.length - 1, Math.floor(times.length * 0.95))
      ]!.toFixed(2),
    ),
    minMs: Number(times[0]!.toFixed(2)),
    maxMs: Number(times[times.length - 1]!.toFixed(2)),
    sample,
  };
}

async function main() {
  const pool = createPool(DATABASE_URL);
  const db = createDb(pool);

  try {
    await applyStartupMigrations(pool);
    await initializeSystemRecords(db);

    const existingCount = Number(
      (await pool.query("SELECT count(*)::int AS cnt FROM books")).rows[0]
        ?.cnt ?? 0,
    );

    let singleUserId = "";
    let multiUserIds: string[] = [];

    if (existingCount < TOTAL_BOOKS) {
      console.log(
        `Populating ${TOTAL_BOOKS.toLocaleString()} books for single-user & multi-user scale benchmarks...`,
      );
      const t0 = performance.now();

      singleUserId = generateId();
      multiUserIds = [generateId(), generateId(), generateId(), generateId()];
      const storageId = generateId();

      await pool.query(
        `INSERT INTO users (id, email, username, display_name, password_hash)
         VALUES
           ($1, 'bench-single@feylore.local', 'benchsingle', 'Bench Single 100k', 'x'),
           ($2, 'bench-u1@feylore.local', 'benchu1', 'Bench Multi 1', 'x'),
           ($3, 'bench-u2@feylore.local', 'benchu2', 'Bench Multi 2', 'x'),
           ($4, 'bench-u3@feylore.local', 'benchu3', 'Bench Multi 3', 'x'),
           ($5, 'bench-u4@feylore.local', 'benchu4', 'Bench Multi 4', 'x')`,
        [singleUserId, ...multiUserIds],
      );

      await pool.query(
        `INSERT INTO storage_locations (id, name, kind, root_path)
         VALUES ($1, 'Bench Volume', 'managed', '/tmp/bench')`,
        [storageId],
      );

      // 500 series
      await pool.query(
        `INSERT INTO book_series (id, name, description)
         SELECT md5('series-' || g)::uuid,
                'Benchmark Series ' || lpad(g::text, 4, '0'),
                'Synthetic benchmark series #' || g
         FROM generate_series(1, 500) g`,
      );

      // 100k books with valid 6-char base36 ids
      await pool.query(
        `INSERT INTO books (id, slug, slug_status, title, subtitle, created_at, updated_at)
         SELECT
           lpad(to_hex(g + 1048576), 6, '0'),
           'bench-book-' || g,
           'canonical',
           'Chronicle ' || lpad(g::text, 6, '0') || ' of the ' || (ARRAY['Lantern','Starlight','Harbour','Conservatory','Meridian','Atlas','Glass','Orchard'])[1 + (g % 8)],
           'Volume ' || (1 + (g % 12)),
           now() - ((100000 - g) || ' seconds')::interval,
           now() - ((100000 - g) || ' seconds')::interval
         FROM generate_series(1, $1) g`,
        [TOTAL_BOOKS],
      );

      // Authors (1 per book across 2,000 distinct author names)
      await pool.query(
        `INSERT INTO book_authors (id, book_id, name, sort_order)
         SELECT md5('ba-' || g)::uuid,
                lpad(to_hex(g + 1048576), 6, '0'),
                'Author ' || lpad((1 + (g % 2000))::text, 4, '0'),
                0
         FROM generate_series(1, $1) g`,
        [TOTAL_BOOKS],
      );

      // Genres (20 genres)
      await pool.query(
        `INSERT INTO book_genres (id, book_id, name)
         SELECT md5('bg-' || g)::uuid,
                lpad(to_hex(g + 1048576), 6, '0'),
                (ARRAY['Fantasy','Science Fiction','Mystery','Historical Fiction','Literary','Non-Fiction','Adventure','Romance','Cozy','Maritime','Dark Academia','Steampunk','Thriller','Biography','Essays','Poetry','Folklore','Horror','Travel','Craft'])[1 + (g % 20)]
         FROM generate_series(1, $1) g`,
        [TOTAL_BOOKS],
      );

      // Series memberships (25,000 books in 500 series = 50 books/series)
      await pool.query(
        `INSERT INTO book_series_members (id, series_id, book_id, position)
         SELECT md5('bsm-' || g)::uuid,
                md5('series-' || (1 + ((g - 1) % 500)))::uuid,
                lpad(to_hex(g + 1048576), 6, '0'),
                1 + ((g - 1) / 500)
         FROM generate_series(1, LEAST($1, 25000)) g`,
        [TOTAL_BOOKS],
      );

      // WEM + Active file-backed representations for all 100k books
      await pool.query(
        `INSERT INTO creative_work_expressions (id, work_type, work_id, label)
         SELECT md5('expr-' || g)::uuid, 'book', lpad(to_hex(g + 1048576), 6, '0'), 'en'
         FROM generate_series(1, $1) g`,
        [TOTAL_BOOKS],
      );
      await pool.query(
        `INSERT INTO creative_work_manifestations (id, expression_id, label)
         SELECT md5('manif-' || g)::uuid, md5('expr-' || g)::uuid, 'Ebook'
         FROM generate_series(1, $1) g`,
        [TOTAL_BOOKS],
      );
      await pool.query(
        `INSERT INTO representations (id, manifestation_id, format, domain_module, status)
         SELECT md5('rep-' || g)::uuid, md5('manif-' || g)::uuid, 'epub', 'books', 'active'
         FROM generate_series(1, $1) g`,
        [TOTAL_BOOKS],
      );
      await pool.query(
        `INSERT INTO files (id, storage_location_id, relative_path, size, media_type)
         SELECT md5('file-' || g)::uuid, $2, 'bench/' || g || '.epub', 65536, 'application/epub+zip'
         FROM generate_series(1, $1) g`,
        [TOTAL_BOOKS, storageId],
      );
      await pool.query(
        `INSERT INTO representation_files (representation_id, file_id, role, sort_order)
         SELECT md5('rep-' || g)::uuid, md5('file-' || g)::uuid, 'content', 0
         FROM generate_series(1, $1) g`,
        [TOTAL_BOOKS],
      );

      // Single-user 100k membership
      await pool.query(
        `INSERT INTO library_memberships (user_id, target_type, target_id, added_at)
         SELECT $2::uuid, 'book', lpad(to_hex(g + 1048576), 6, '0'), now() - ((100000 - g) || ' seconds')::interval
         FROM generate_series(1, $1) g`,
        [TOTAL_BOOKS, singleUserId],
      );

      // Multi-user memberships (u1: 50k overlapping, u2: 25k overlapping, u3: 10k disjoint tail, u4: 1k small library)
      await pool.query(
        `INSERT INTO library_memberships (user_id, target_type, target_id)
         SELECT $2::uuid, 'book', lpad(to_hex(g + 1048576), 6, '0') FROM generate_series(1, LEAST($1, 50000)) g
         UNION ALL
         SELECT $3::uuid, 'book', lpad(to_hex(g + 1048576), 6, '0') FROM generate_series(25001, LEAST($1, 50000)) g
         UNION ALL
         SELECT $4::uuid, 'book', lpad(to_hex(g + 1048576), 6, '0') FROM generate_series(GREATEST(1, $1 - 9999), $1) g
         UNION ALL
         SELECT $5::uuid, 'book', lpad(to_hex(g + 1048576), 6, '0') FROM generate_series(1, LEAST($1, 1000)) g`,
        [TOTAL_BOOKS, ...multiUserIds],
      );

      await pool.query("ANALYZE");
      console.log(
        `Seeded & analyzed ${TOTAL_BOOKS.toLocaleString()} books in ${((performance.now() - t0) / 1000).toFixed(1)}s`,
      );
    } else {
      const usersRes = await pool.query(
        "SELECT id, username FROM users WHERE username LIKE 'bench%' ORDER BY username",
      );
      singleUserId = usersRes.rows.find(
        (r) => r.username === "benchsingle",
      )?.id;
      multiUserIds = usersRes.rows
        .filter((r) => r.username !== "benchsingle")
        .map((r) => r.id);
    }

    // Track exact DB query count for a 50-item page
    let queryCount = 0;
    const origQuery = pool.query.bind(pool);
    (pool as unknown as { query: typeof pool.query }).query = ((
      ...args: unknown[]
    ) => {
      queryCount++;
      return (origQuery as (...a: unknown[]) => unknown)(...args);
    }) as typeof pool.query;

    queryCount = 0;
    const samplePage = await listBooksSql(db, singleUserId, {
      sort: "title",
      order: "asc",
      page: 1,
      limit: 50,
    });
    const queriesPer50ItemPage = queryCount;
    (pool as unknown as { query: typeof pool.query }).query = origQuery;

    // Run timed measurements
    const singlePage1Title = await measure(() =>
      listBooksSql(db, singleUserId, {
        sort: "title",
        order: "asc",
        page: 1,
        limit: 50,
      }),
    );
    const singlePage200Title = await measure(() =>
      listBooksSql(db, singleUserId, {
        sort: "title",
        order: "asc",
        page: 200,
        limit: 50,
      }),
    );
    const singleSortAuthor = await measure(() =>
      listBooksSql(db, singleUserId, {
        sort: "author",
        order: "asc",
        page: 1,
        limit: 50,
      }),
    );
    const singleGenreFilter = await measure(() =>
      listBooksSql(db, singleUserId, {
        genre: "Fantasy",
        sort: "title",
        order: "asc",
        page: 1,
        limit: 50,
      }),
    );
    const singleSearchQ = await measure(() =>
      listBooksSql(db, singleUserId, {
        q: "Lantern",
        sort: "title",
        order: "asc",
        page: 1,
        limit: 50,
      }),
    );
    const singleSeriesPage1 = await measure(() =>
      listSeriesSql(db, singleUserId, {
        page: 1,
        limit: 24,
        sort: "name",
        order: "asc",
      }),
    );
    const singleGenresPage1 = await measure(() =>
      listGenresSql(db, singleUserId, {
        page: 1,
        limit: 48,
        sort: "count",
        order: "desc",
      }),
    );

    // Multi-user scenarios against the same 100k catalog
    const multi50k = await measure(() =>
      listBooksSql(db, multiUserIds[0]!, {
        sort: "title",
        order: "asc",
        page: 1,
        limit: 50,
      }),
    );
    const multi10k = await measure(() =>
      listBooksSql(db, multiUserIds[2]!, {
        sort: "addedAt",
        order: "desc",
        page: 1,
        limit: 50,
      }),
    );
    const multi1k = await measure(() =>
      listBooksSql(db, multiUserIds[3]!, {
        sort: "title",
        order: "asc",
        page: 1,
        limit: 50,
      }),
    );

    // EXPLAIN (ANALYZE, BUFFERS) on default browse query for single-user 100k & multi-user 1k
    const explainSingle = await pool.query(
      `EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON)
       SELECT b.id, b.title, lm.added_at
       FROM books b
       JOIN library_memberships lm ON lm.user_id = $1 AND lm.target_type = 'book' AND lm.target_id = b.id
       WHERE EXISTS (
         SELECT 1 FROM creative_work_expressions e
         JOIN creative_work_manifestations m ON m.expression_id = e.id
         JOIN representations r ON r.manifestation_id = m.id
         JOIN representation_files rf ON rf.representation_id = r.id
         WHERE e.work_type = 'book' AND e.work_id = b.id AND r.status = 'active' AND r.unavailable_at IS NULL
       )
       ORDER BY lower(b.title) ASC, b.id ASC
       LIMIT 50 OFFSET 0`,
      [singleUserId],
    );

    const explainMulti1k = await pool.query(
      `EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON)
       SELECT b.id, b.title, lm.added_at
       FROM books b
       JOIN library_memberships lm ON lm.user_id = $1 AND lm.target_type = 'book' AND lm.target_id = b.id
       WHERE EXISTS (
         SELECT 1 FROM creative_work_expressions e
         JOIN creative_work_manifestations m ON m.expression_id = e.id
         JOIN representations r ON r.manifestation_id = m.id
         JOIN representation_files rf ON rf.representation_id = r.id
         WHERE e.work_type = 'book' AND e.work_id = b.id AND r.status = 'active' AND r.unavailable_at IS NULL
       )
       ORDER BY lower(b.title) ASC, b.id ASC
       LIMIT 50 OFFSET 0`,
      [multiUserIds[3]!],
    );

    const report = {
      capturedAt: new Date().toISOString(),
      dataset: {
        totalBooks: TOTAL_BOOKS,
        totalSeries: 500,
        singleUserMemberships: TOTAL_BOOKS,
        multiUserMemberships: {
          user1: 50000,
          user2: 25000,
          user3: 10000,
          user4: 1000,
        },
      },
      queriesPer50ItemPage,
      samplePageItemCount: samplePage.items.length,
      samplePageTotal: samplePage.total,
      singleUser100k: {
        browseTitlePage1: {
          ...singlePage1Title,
          sample: undefined,
          total: singlePage1Title.sample.total,
        },
        browseTitlePage200: {
          ...singlePage200Title,
          sample: undefined,
          total: singlePage200Title.sample.total,
        },
        browseAuthorPage1: {
          ...singleSortAuthor,
          sample: undefined,
          total: singleSortAuthor.sample.total,
        },
        filterGenreFantasy: {
          ...singleGenreFilter,
          sample: undefined,
          total: singleGenreFilter.sample.total,
        },
        searchLantern: {
          ...singleSearchQ,
          sample: undefined,
          total: singleSearchQ.sample.total,
        },
        seriesPage1: {
          ...singleSeriesPage1,
          sample: undefined,
          total: singleSeriesPage1.sample.total,
        },
        genresPage1: {
          ...singleGenresPage1,
          sample: undefined,
          total: singleGenresPage1.sample.total,
        },
      },
      multiUser100kCatalog: {
        user50kTitlePage1: {
          ...multi50k,
          sample: undefined,
          total: multi50k.sample.total,
        },
        user10kAddedAtDescPage1: {
          ...multi10k,
          sample: undefined,
          total: multi10k.sample.total,
        },
        user1kTitlePage1: {
          ...multi1k,
          sample: undefined,
          total: multi1k.sample.total,
        },
      },
      explainSummary: {
        singleUser100kExecutionMs:
          explainSingle.rows[0]["QUERY PLAN"][0]["Execution Time"],
        singleUser100kPlanningMs:
          explainSingle.rows[0]["QUERY PLAN"][0]["Planning Time"],
        multiUser1kExecutionMs:
          explainMulti1k.rows[0]["QUERY PLAN"][0]["Execution Time"],
        multiUser1kPlanningMs:
          explainMulti1k.rows[0]["QUERY PLAN"][0]["Planning Time"],
      },
    };

    await fs.mkdir(path.dirname(OUT_FILE), { recursive: true });
    await fs.writeFile(OUT_FILE, JSON.stringify(report, null, 2), "utf8");
    console.log(JSON.stringify(report, null, 2));
  } finally {
    await pool.end();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
