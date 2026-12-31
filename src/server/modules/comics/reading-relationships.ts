import { sql, type SQL } from "drizzle-orm";
import type { Database } from "../../db/client.js";

export interface ComicReadingState {
  id: string;
  title: string;
  slug: string;
  issueNumberText: string | null;
  seriesId: string | null;
  kind: string;
  direct: boolean;
  derived: boolean;
  partial: boolean;
  sourceId: string | null;
  digital: boolean;
  physical: boolean;
  external: boolean;
  completedAt: string | null;
}

/**
 * Read current user-scoped completion from canonical reading state and live
 * collection mappings. Derived coverage is deliberately never persisted as an
 * occurrence or session, so editing a mapping immediately changes this result.
 */
export async function comicReadingStates(
  db: Database,
  userId: string,
  ids: string[],
): Promise<Map<string, ComicReadingState>> {
  if (ids.length === 0) return new Map();

  const { rows } = await db.$client.query<ComicReadingState>(
    `
      SELECT
        c.id,
        c.title,
        c.slug,
        c.issue_number_text AS "issueNumberText",
        c.series_id AS "seriesId",
        c.publication_kind AS kind,
        direct.completed_at IS NOT NULL AS direct,
        coverage.source_id IS NOT NULL AS derived,
        COALESCE(partial.found, false) AS partial,
        coverage.source_id AS "sourceId",
        COALESCE(direct.completed_at, coverage.completed_at)::text AS "completedAt",
        EXISTS (
          SELECT 1
          FROM creative_work_expressions e
          JOIN creative_work_manifestations m ON m.expression_id = e.id
          JOIN representations r ON r.manifestation_id = m.id
            AND r.status = 'active' AND r.removed_at IS NULL AND r.unavailable_at IS NULL
          JOIN representation_files rf ON rf.representation_id = r.id
          JOIN files f ON f.id = rf.file_id AND f.missing_at IS NULL
          WHERE e.work_type = 'comic' AND e.work_id = c.id
        ) AS digital,
        EXISTS (
          SELECT 1 FROM physical_holdings h
          WHERE h.user_id = $1 AND h.work_type = 'comic' AND h.work_id = c.id
        ) AS physical,
        EXISTS (
          SELECT 1 FROM comic_external_sources ex WHERE ex.comic_id = c.id
        ) AS external
      FROM comics c
      JOIN library_memberships lm ON lm.target_type = 'comic'
        AND lm.target_id = c.id AND lm.user_id = $1
      LEFT JOIN LATERAL (
        SELECT max(completed_at) AS completed_at
        FROM (
          SELECT ro.completed_at
          FROM consumption_occurrences ro
          WHERE ro.user_id = $1 AND ro.work_type = 'comic'
            AND ro.work_id = c.id AND ro.status = 'completed'
            AND ro.dismissed_at IS NULL
          UNION ALL
          SELECT wrr.updated_at
          FROM work_consumption_records wrr
          WHERE wrr.user_id = $1 AND wrr.work_type = 'comic'
            AND wrr.work_id = c.id AND wrr.status = 'completed'
        ) completions
      ) direct ON true
      LEFT JOIN LATERAL (
        SELECT ce.collection_comic_id AS source_id,
          COALESCE(max(ro.completed_at), max(wrr.updated_at)) AS completed_at
        FROM comic_collection_entries ce
        JOIN library_memberships own ON own.user_id = $1
          AND own.target_type = 'comic' AND own.target_id = ce.collection_comic_id
        LEFT JOIN consumption_occurrences ro ON ro.user_id = $1
          AND ro.work_type = 'comic' AND ro.work_id = ce.collection_comic_id
          AND ro.status = 'completed' AND ro.dismissed_at IS NULL
        LEFT JOIN work_consumption_records wrr ON wrr.user_id = $1
          AND wrr.work_type = 'comic' AND wrr.work_id = ce.collection_comic_id
          AND wrr.status = 'completed'
        WHERE ce.coverage_type = 'full' AND (
          ce.collected_comic_id = c.id OR (
            ce.collected_comic_id IS NULL AND ce.issue_number_text = c.issue_number_text
            AND EXISTS (SELECT 1 FROM comic_series s WHERE s.id = c.series_id
              AND lower(trim(s.title)) = lower(trim(ce.series_title)))
          )
        )
        GROUP BY ce.collection_comic_id
        HAVING count(ro.id) > 0 OR count(wrr.id) > 0
        ORDER BY COALESCE(max(ro.completed_at), max(wrr.updated_at)) DESC NULLS LAST,
          ce.collection_comic_id
        LIMIT 1
      ) coverage ON true
      LEFT JOIN LATERAL (
        SELECT true AS found
        FROM comic_collection_entries ce
        JOIN library_memberships own ON own.user_id = $1
          AND own.target_type = 'comic' AND own.target_id = ce.collection_comic_id
        WHERE (
          ce.collected_comic_id = c.id OR (
            ce.collected_comic_id IS NULL AND ce.issue_number_text = c.issue_number_text
            AND EXISTS (SELECT 1 FROM comic_series s WHERE s.id = c.series_id
              AND lower(trim(s.title)) = lower(trim(ce.series_title)))
          )
        )
          AND ce.coverage_type IN ('partial', 'excerpt')
        LIMIT 1
      ) partial ON true
      WHERE c.id = ANY($2::text[])
    `,
    [userId, ids],
  );

  return new Map(rows.map((row) => [row.id, row]));
}

/** Current direct or reliable full collected-edition completion for a Work. */
export function comicCompleted(userId: string, work: SQL): SQL {
  return sql`(
    EXISTS (
      SELECT 1 FROM work_consumption_records wrr
      WHERE wrr.user_id = ${userId} AND wrr.work_type = 'comic'
        AND wrr.work_id = ${work} AND wrr.status = 'completed'
    )
    OR EXISTS (
      SELECT 1
      FROM comic_collection_entries ce
      JOIN library_memberships lm ON lm.user_id = ${userId}
        AND lm.target_type = 'comic' AND lm.target_id = ce.collection_comic_id
      WHERE ce.coverage_type = 'full' AND (
        ce.collected_comic_id = ${work} OR (
          ce.collected_comic_id IS NULL AND EXISTS (
            SELECT 1 FROM comics target
            JOIN comic_series s ON s.id = target.series_id
            WHERE target.id = ${work}
              AND target.issue_number_text = ce.issue_number_text
              AND lower(trim(s.title)) = lower(trim(ce.series_title))
          )
        )
      )
        AND (
          EXISTS (
            SELECT 1 FROM work_consumption_records wrr
            WHERE wrr.user_id = ${userId} AND wrr.work_type = 'comic'
              AND wrr.work_id = ce.collection_comic_id AND wrr.status = 'completed'
          )
        )
    )
  )`;
}
