import { sql } from "drizzle-orm";
import type { Database } from "../../db/client.js";

// Only account-owned state with existing cascade semantics may be removed.
// Shared ownership, canonical metadata provenance and other users' records require
// explicit resolution; disabling is always the conservative alternative.
const personalTables = new Set([
  "sessions",
  "user_roles",
  "user_preferences",
  "user_oidc_identities",
  "oidc_auth_states",
  "password_reset_tokens",
  "devices",
  "downloads",
  "user_external_post_credentials",
  "connected_accounts",
  "client_app_credentials",
  "user_favorites",
  "user_ratings",
  "user_advanced_ratings",
  "user_profiles",
  "user_profile_links",
  "user_profile_artifacts",
  "profile_obsessions",
  "user_follows",
  "user_blocks",
  "user_presence_state",
  "presence_sessions",
  "user_stat_facts",
  "user_planned_items",
  "user_release_tracks",
  "user_achievements",
  "personal_tags",
  "podcast_subscriptions",
  "podcast_episode_user_state",
  "podcast_queue_items",
  "comic_series_follows",
  "comic_discovery_wishes",
  "activity_events",
  "goals",
  "import_activity",
  "goodreads_import_staging",
  "representation_progress",
  "work_consumption_records",
  "consumption_occurrences",
  "consumption_sessions",
  "consumption_session_intervals",
  "progress_observations",
  "journal_entries",
  "journal_entry_locators",
  "user_bookmarks",
  "user_annotations",
  "user_reviews",
  "sync_policies",
  "sync_cursors",
  "sync_conflicts",
  "external_sync_tombstones",
  "user_notification_preferences",
  "notifications",
  "club_members",
  "user_reader_preferences",
  "user_work_reader_preferences",
]);
export async function accountDeletionImpact(db: Database, id: string) {
  const constraints = await db.execute(
    sql`SELECT c.confdeltype,n.nspname,t.relname,a.attname FROM pg_constraint c JOIN pg_class t ON t.oid=c.conrelid JOIN pg_namespace n ON n.oid=t.relnamespace JOIN pg_attribute a ON a.attrelid=t.oid AND a.attnum=c.conkey[1] WHERE c.contype='f' AND c.confrelid='users'::regclass AND n.nspname='public' ORDER BY t.relname,a.attname LIMIT 256`,
  );
  if (constraints.rows.length === 256)
    throw new Error("Account reference limit exceeded");
  let blocked = false;
  for (const r of constraints.rows) {
    if (
      r.confdeltype === "n" ||
      (r.confdeltype === "c" &&
        personalTables.has(String(r.relname)) &&
        ["user_id", "recipient_user_id", "owner_user_id"].includes(
          String(r.attname),
        ))
    )
      continue;
    const table = String(r.relname),
      column = String(r.attname);
    if (!/^[a-z_][a-z0-9_]*$/.test(table) || !/^[a-z_][a-z0-9_]*$/.test(column))
      throw new Error("Unsupported account reference");
    const found = await db.execute(
      sql`SELECT 1 FROM ${sql.identifier(table)} WHERE ${sql.identifier(column)}=${id} LIMIT 1`,
    );
    if (found.rows.length) {
      blocked = true;
      break;
    }
  }
  return {
    deletionBlocked: blocked,
    policy: "preserve_shared_and_retained_records" as const,
    privateContentExported: false,
    alternative: "disable_account" as const,
  };
}
