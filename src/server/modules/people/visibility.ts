import { sql, type SQL } from "drizzle-orm";
import type { AuthUser } from "../authorization/service.js";
import { PERMISSIONS } from "../../../shared/permissions.js";
import type { MediaModuleId } from "../../../shared/media-modules.js";

/**
 * Maps viewer permissions + enabled media modules to the exact `person_credits.target_type`
 * values that this viewer is permitted to see.
 */
export function getViewerAllowedTargetTypes(
  user: AuthUser,
  enabledModules: readonly MediaModuleId[],
): string[] {
  const enabled = new Set(enabledModules);
  const allowed: string[] = [];

  if (enabled.has("books") && user.permissions.has(PERMISSIONS.BOOKS_READ)) {
    allowed.push("book");
  }
  if (enabled.has("comics") && user.permissions.has(PERMISSIONS.COMICS_READ)) {
    allowed.push("comic");
  }
  if (
    enabled.has("audiobooks") &&
    user.permissions.has(PERMISSIONS.AUDIOBOOKS_READ)
  ) {
    allowed.push("audiobook");
  }
  if (
    enabled.has("audiobooks") &&
    user.permissions.has(PERMISSIONS.PODCASTS_READ)
  ) {
    allowed.push("podcast");
  }
  if (enabled.has("music") && user.permissions.has(PERMISSIONS.MUSIC_READ)) {
    allowed.push("album", "track");
  }
  if (enabled.has("video") && user.permissions.has(PERMISSIONS.MOVIES_READ)) {
    allowed.push("movie");
  }
  if (enabled.has("video") && user.permissions.has(PERMISSIONS.TV_READ)) {
    allowed.push("tvShow");
  }

  return allowed;
}

/**
 * SQL predicate ensuring a `person_credits` row points to a library work
 * that `userId` is actually authorized to view (via membership, physical holding,
 * or public/owned podcast access).
 */
export function accessibleCreditTargetSql(
  userId: string,
  targetTypeCol: unknown,
  targetIdCol: unknown,
): SQL {
  return sql`(
    (${targetTypeCol} = 'book' AND (
      EXISTS (SELECT 1 FROM library_memberships lm WHERE lm.user_id = ${userId} AND lm.target_type = 'book' AND lm.target_id = ${targetIdCol})
      OR EXISTS (SELECT 1 FROM physical_holdings ph WHERE ph.user_id = ${userId} AND ph.work_type = 'book' AND ph.work_id = ${targetIdCol})
    ))
    OR (${targetTypeCol} = 'comic' AND (
      EXISTS (SELECT 1 FROM library_memberships lm WHERE lm.user_id = ${userId} AND lm.target_type = 'comic' AND lm.target_id = ${targetIdCol})
      OR EXISTS (SELECT 1 FROM physical_holdings ph WHERE ph.user_id = ${userId} AND ph.work_type = 'comic' AND ph.work_id = ${targetIdCol})
    ))
    OR (${targetTypeCol} = 'audiobook' AND (
      EXISTS (SELECT 1 FROM library_memberships lm WHERE lm.user_id = ${userId} AND lm.target_type = 'audiobook' AND lm.target_id = ${targetIdCol})
      OR EXISTS (SELECT 1 FROM physical_holdings ph WHERE ph.user_id = ${userId} AND ph.work_type = 'audiobook' AND ph.work_id = ${targetIdCol})
    ))
    OR (${targetTypeCol} = 'movie' AND EXISTS (
      SELECT 1 FROM library_memberships lm WHERE lm.user_id = ${userId} AND lm.target_type = 'movie' AND lm.target_id = ${targetIdCol}
    ))
    OR (${targetTypeCol} = 'tvShow' AND EXISTS (
      SELECT 1 FROM library_memberships lm WHERE lm.user_id = ${userId} AND lm.target_type = 'show' AND lm.target_id = ${targetIdCol}
    ))
    OR (${targetTypeCol} = 'album' AND EXISTS (
      SELECT 1 FROM library_memberships lm WHERE lm.user_id = ${userId} AND lm.target_type = 'album' AND lm.target_id = ${targetIdCol}
    ))
    OR (${targetTypeCol} = 'track' AND EXISTS (
      SELECT 1 FROM music_tracks mt
      JOIN library_memberships lm ON lm.user_id = ${userId} AND lm.target_type = 'album' AND lm.target_id = mt.album_id
      WHERE mt.id::text = ${targetIdCol}
    ))
    OR (${targetTypeCol} = 'podcast' AND EXISTS (
      SELECT 1 FROM podcast_shows ps
      WHERE ps.id = ${targetIdCol}
        AND (ps.local_owner_id IS NULL OR ps.local_owner_id = ${userId})
    ))
  )`;
}
