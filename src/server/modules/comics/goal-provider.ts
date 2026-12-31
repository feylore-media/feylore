import type { Database } from "../../db/client.js";
import type { GoalCandidateProvider } from "../../../shared/goal-registry.js";

type ComicCandidateRow = {
  id: string;
  workId: string;
  title: string;
  completedAt: Date;
  publicationKind: string;
  publisher: string | null;
  seriesId: string | null;
  creators: string[];
  genres: string[];
};

function candidate(
  row: ComicCandidateRow,
  distinctKey: string,
  derivedCoverage = false,
) {
  return {
    workType: "comic",
    workId: row.workId,
    occurredAt: row.completedAt,
    distinctKey,
    attributes: {
      mediaType: "comics",
      title: row.title,
      finished: true,
      derivedCoverage,
      publicationKind: row.publicationKind,
      publisher: row.publisher,
      seriesIds: row.seriesId ? [row.seriesId] : [],
      creatorPersonIds: row.creators,
      genre: row.genres,
    },
  };
}

const workMetadata = `
  c.id AS "workId", c.title, c.publication_kind AS "publicationKind",
  c.publisher, c.series_id AS "seriesId",
  ARRAY(SELECT pc.people_id FROM person_credits pc
    WHERE pc.target_type = 'comic' AND pc.target_id = c.id ORDER BY pc.sort_order) AS creators,
  ARRAY(SELECT cg.name FROM comic_genres cg WHERE cg.comic_id = c.id ORDER BY cg.name) AS genres`;

export function comicGoalProvider(db: Database): GoalCandidateProvider {
  return {
    id: "comic-reading",
    domains: ["comics"],
    activities: ["completed"],
    async getCandidates({ userId, period }) {
      const parameters = [userId, period.startsAt, period.endsAt];
      const [occurrences, manualCompletions, derived] = await Promise.all([
        db.$client.query<ComicCandidateRow>(
          `
          SELECT ro.id, ${workMetadata}, ro.completed_at AS "completedAt"
          FROM consumption_occurrences ro
          JOIN comics c ON c.id = ro.work_id
          JOIN library_memberships lm ON lm.user_id = ro.user_id
            AND lm.target_type = 'comic' AND lm.target_id = c.id
          WHERE ro.user_id = $1 AND ro.work_type = 'comic' AND ro.status = 'completed'
            AND ro.dismissed_at IS NULL
            AND ($2::timestamptz IS NULL OR ro.completed_at >= $2)
            AND ($3::timestamptz IS NULL OR ro.completed_at < $3)
        `,
          parameters,
        ),
        db.$client.query<ComicCandidateRow>(
          `
          SELECT 'manual:' || wrr.work_id AS id, ${workMetadata}, wrr.updated_at AS "completedAt"
          FROM work_consumption_records wrr
          JOIN comics c ON c.id = wrr.work_id
          JOIN library_memberships lm ON lm.user_id = wrr.user_id
            AND lm.target_type = 'comic' AND lm.target_id = c.id
          WHERE wrr.user_id = $1 AND wrr.work_type = 'comic' AND wrr.status = 'completed'
            AND NOT EXISTS (
              SELECT 1 FROM consumption_occurrences ro
              WHERE ro.user_id = wrr.user_id AND ro.work_type = 'comic'
                AND ro.work_id = wrr.work_id AND ro.status = 'completed'
                AND ro.dismissed_at IS NULL
            )
            AND ($2::timestamptz IS NULL OR wrr.updated_at >= $2)
            AND ($3::timestamptz IS NULL OR wrr.updated_at < $3)
        `,
          parameters,
        ),
        db.$client.query<ComicCandidateRow>(
          `
          SELECT DISTINCT ON (c.id) 'coverage:' || c.id AS id, ${workMetadata}, source.completed_at AS "completedAt"
          FROM comics c
          JOIN library_memberships target_lm ON target_lm.user_id = $1
            AND target_lm.target_type = 'comic' AND target_lm.target_id = c.id
          JOIN comic_collection_entries ce ON ce.coverage_type = 'full'
            AND (
              ce.collected_comic_id = c.id OR (
                ce.collected_comic_id IS NULL AND ce.issue_number_text = c.issue_number_text
                AND EXISTS (SELECT 1 FROM comic_series s WHERE s.id = c.series_id
                  AND lower(trim(s.title)) = lower(trim(ce.series_title)))
              )
            )
          JOIN library_memberships source_lm ON source_lm.user_id = $1
            AND source_lm.target_type = 'comic' AND source_lm.target_id = ce.collection_comic_id
          JOIN LATERAL (
            SELECT completed_at FROM consumption_occurrences ro
            WHERE ro.user_id = $1 AND ro.work_type = 'comic'
              AND ro.work_id = ce.collection_comic_id AND ro.status = 'completed'
              AND ro.dismissed_at IS NULL
            UNION ALL
            SELECT updated_at FROM work_consumption_records wrr
            WHERE wrr.user_id = $1 AND wrr.work_type = 'comic'
              AND wrr.work_id = ce.collection_comic_id AND wrr.status = 'completed'
              AND NOT EXISTS (SELECT 1 FROM consumption_occurrences ro
                WHERE ro.user_id = $1 AND ro.work_type = 'comic'
                  AND ro.work_id = wrr.work_id AND ro.status = 'completed'
                  AND ro.dismissed_at IS NULL)
          ) source ON ($2::timestamptz IS NULL OR source.completed_at >= $2)
            AND ($3::timestamptz IS NULL OR source.completed_at < $3)
          WHERE NOT EXISTS (
            SELECT 1 FROM consumption_occurrences ro WHERE ro.user_id = $1
              AND ro.work_type = 'comic' AND ro.work_id = c.id AND ro.status = 'completed'
              AND ro.dismissed_at IS NULL
          ) AND NOT EXISTS (
            SELECT 1 FROM work_consumption_records wrr WHERE wrr.user_id = $1
              AND wrr.work_type = 'comic' AND wrr.work_id = c.id AND wrr.status = 'completed'
          )
          ORDER BY c.id, source.completed_at DESC, ce.collection_comic_id
        `,
          parameters,
        ),
      ]);

      return [
        ...occurrences.rows.map((row) =>
          candidate(row, `occurrence:${row.id}`),
        ),
        ...manualCompletions.rows.map((row) =>
          candidate(row, `work:${row.workId}`),
        ),
        ...derived.rows.map((row) =>
          candidate(row, `work:${row.workId}`, true),
        ),
      ];
    },
  };
}
