import type { Database } from "../../db/client.js";
import type {
  PlaybackDomain,
  RecentPlayback,
} from "../../../shared/playback.js";

// Only the latest checkpoint per subject is shown. Keep past files and
// checkpoints out of the list when a user loses access to a library.
export async function recentPlayback(
  db: Database,
  userId: string,
  domain: PlaybackDomain,
  offset: number,
) {
  const type = {
    audiobooks: "audiobook",
    podcasts: "podcast_episode",
    music: "track",
    movies: "movie",
    tv: "tv_episode",
  }[domain];
  const result = await db.$client.query<RecentPlayback>(
    `
 SELECT coalesce(ab.title,pe.title,tr.title,m.title,ep.title) AS title,
 coalesce(ab.subtitle,ps.title,al.title,m.subtitle,sh.title) AS subtitle,
 p.representation_id AS "representationId",p.updated_at AS "updatedAt",p.locator_json AS locator
 FROM user_progress p
 JOIN representations r ON r.id=p.representation_id AND r.unavailable_at IS NULL
 LEFT JOIN creative_work_manifestations wm ON wm.id=r.manifestation_id
 LEFT JOIN creative_work_expressions we ON we.id=wm.expression_id
 LEFT JOIN audiobooks ab ON p.subject_type='audiobook' AND ab.id=p.subject_id
 LEFT JOIN movies m ON p.subject_type='movie' AND m.id=p.subject_id
 LEFT JOIN tv_episodes ep ON p.subject_type='tv_episode' AND ep.id=p.subject_id
 LEFT JOIN tv_shows sh ON sh.id=ep.show_id
 LEFT JOIN podcast_episodes pe ON p.subject_type='podcast_episode' AND pe.id::text=p.subject_id AND pe.unavailable_at IS NULL
 LEFT JOIN podcast_shows ps ON ps.id=pe.show_id
 LEFT JOIN music_tracks tr ON p.subject_type='track' AND tr.id::text=p.subject_id AND tr.representation_id=r.id
 LEFT JOIN albums al ON al.id=tr.album_id
 LEFT JOIN library_memberships lm ON lm.user_id=p.user_id AND lm.target_type=CASE p.subject_type WHEN 'tv_episode' THEN 'show' WHEN 'track' THEN 'album' ELSE p.subject_type END
 AND lm.target_id=coalesce(ep.show_id,tr.album_id,p.subject_id)
 WHERE p.user_id=$1 AND p.subject_type=$2 AND p.locator_json->>'kind'='playback'
 AND (CASE WHEN p.subject_type='podcast_episode' THEN ps.id IS NOT NULL AND (ps.local_owner_id IS NULL OR ps.local_owner_id=p.user_id) ELSE lm.user_id IS NOT NULL END)
 AND (CASE WHEN p.subject_type='track' THEN tr.id IS NOT NULL AND r.domain_module='music' ELSE we.work_type=p.subject_type AND we.work_id=p.subject_id END)
 AND coalesce(ab.title,pe.title,tr.title,m.title,ep.title) IS NOT NULL
 ORDER BY p.updated_at DESC,p.id DESC LIMIT 31 OFFSET $3`,
    [userId, type, offset],
  );
  return {
    items: result.rows.slice(0, 30),
    next: result.rows.length > 30 ? offset + 30 : null,
  };
}
