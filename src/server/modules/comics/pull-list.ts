import type { Database } from "../../db/client.js";
import type { ComicPullItem } from "../../../shared/comics.js";

/** Personal review of existing catalog and subscription records; never acquires media. */
export async function comicPullList(
  db: Database,
  userId: string,
  page: number,
) {
  const { rows } = await db.$client.query<ComicPullItem>(
    `
    WITH visible_series AS (
      SELECT DISTINCT c.series_id AS id FROM comics c
      JOIN library_memberships lm ON lm.target_type='comic' AND lm.target_id=c.id AND lm.user_id=$1
      WHERE c.series_id IS NOT NULL
    ), followed AS (
      SELECT urt.subject_id::uuid AS series_id FROM user_release_tracks urt
      JOIN visible_series v ON v.id = urt.subject_id::uuid
      WHERE urt.user_id=$1 AND urt.subject_type='comic_series'
    ), entries AS (
      SELECT 'publication:' || c.id AS key, 'publication'::text AS kind,
        c.title, '/comics/' || c.slug AS href, s.title AS "seriesTitle",
        c.release_date::text AS "releaseDate",
        EXISTS(SELECT 1 FROM user_planned_items p WHERE p.user_id=$1 AND p.subject_type='comic'
          AND p.subject_id=c.id AND p.intent='acquisition_wishlist') AS wishlist,
        EXISTS(SELECT 1 FROM physical_holdings h WHERE h.user_id=$1 AND h.work_type='comic' AND h.work_id=c.id) AS physical,
        EXISTS(SELECT 1 FROM creative_work_expressions e
          JOIN creative_work_manifestations m ON m.expression_id=e.id
          JOIN representations r ON r.manifestation_id=m.id AND r.status='active' AND r.removed_at IS NULL AND r.unavailable_at IS NULL
          JOIN representation_files rf ON rf.representation_id=r.id
          JOIN files f ON f.id=rf.file_id AND f.missing_at IS NULL
          WHERE e.work_type='comic' AND e.work_id=c.id) AS digital
      FROM comics c JOIN library_memberships lm ON lm.target_id=c.id AND lm.target_type='comic' AND lm.user_id=$1
      LEFT JOIN comic_series s ON s.id=c.series_id
      WHERE c.series_id IN (SELECT series_id FROM followed)
        OR EXISTS(SELECT 1 FROM user_planned_items p WHERE p.user_id=$1 AND p.subject_type='comic'
          AND p.subject_id=c.id AND p.intent='acquisition_wishlist')
      UNION ALL
      SELECT 'missing:' || mi.id, 'missing', mi.issue_number_text, '/comics/series/' || s.slug,
        s.title, mi.release_date::text, false, false, false
      FROM comic_missing_issues mi JOIN followed f ON f.series_id=mi.series_id
      JOIN comic_series s ON s.id=mi.series_id
      WHERE NOT EXISTS(SELECT 1 FROM comics c JOIN library_memberships lm
        ON lm.target_type='comic' AND lm.target_id=c.id AND lm.user_id=$1
        WHERE c.series_id=mi.series_id AND c.issue_sort_key=mi.issue_sort_key)
      UNION ALL
      SELECT 'release:' || pr.id, 'release', pr.title, '/comics/series/' || s.slug,
        s.title, pr.published_at::date::text, false, false, false
      FROM publication_releases pr JOIN podcast_feeds pf ON pf.id=pr.feed_id
      JOIN publication_follows fol ON fol.feed_id=pf.id AND fol.user_id=$1
      JOIN visible_series v ON v.id=pf.comic_series_id
      JOIN comic_series s ON s.id=v.id
      WHERE pf.owner_user_id IS NULL OR pf.owner_user_id=$1
    ) SELECT * FROM entries ORDER BY wishlist DESC, "releaseDate" DESC NULLS LAST, key
      LIMIT 31 OFFSET $2`,
    [userId, (page - 1) * 30],
  );
  return { data: rows.slice(0, 30), page, hasNext: rows.length > 30 };
}
