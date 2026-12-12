/**
 * Key-scoped persistence for `user_preferences.settings_json`.
 *
 * Writers must not read-modify-replace the entire JSON document. All updates
 * go through PostgreSQL JSONB operators so concurrent writers of unrelated keys
 * cannot silently revert each other.
 */

import { sql } from "drizzle-orm";
import type { Database } from "../../db/client.js";
import * as schema from "../../db/schema.js";
import { eq } from "drizzle-orm";

const PREFERENCE_KEY_PATTERN = /^[a-zA-Z][a-zA-Z0-9_.]*$/;

export type CreateOnlyPreferenceResult =
  { status: "created"; value: unknown } | { status: "exists"; value: unknown };

export function assertUserPreferenceKey(key: string): void {
  if (!PREFERENCE_KEY_PATTERN.test(key)) {
    throw new Error(`Unsafe user preference key: ${key}`);
  }
}

function asJsonLiteral(value: unknown): string {
  return JSON.stringify(value);
}

/**
 * Atomically set one top-level key in `settings_json`, creating the preferences
 * row when needed. Unrelated keys are preserved.
 */
export async function setUserPreferenceJsonKey(
  db: Database,
  userId: string,
  key: string,
  value: unknown,
): Promise<void> {
  assertUserPreferenceKey(key);
  const json = asJsonLiteral(value);
  await db.execute(sql`
    INSERT INTO user_preferences (user_id, settings_json)
    VALUES (
      ${userId}::uuid,
      jsonb_build_object(${key}::text, ${json}::jsonb)
    )
    ON CONFLICT (user_id) DO UPDATE
    SET settings_json = jsonb_set(
      coalesce(user_preferences.settings_json, '{}'::jsonb),
      ARRAY[${key}::text],
      ${json}::jsonb,
      true
    )
  `);
}

/**
 * Atomically remove one top-level key from `settings_json`. No-op when the row
 * or key is absent. Unrelated keys are preserved.
 */
export async function deleteUserPreferenceJsonKey(
  db: Database,
  userId: string,
  key: string,
): Promise<void> {
  assertUserPreferenceKey(key);
  await db.execute(sql`
    UPDATE user_preferences
    SET settings_json = coalesce(settings_json, '{}'::jsonb) - ${key}::text
    WHERE user_id = ${userId}::uuid
      AND coalesce(settings_json, '{}'::jsonb) ? ${key}::text
  `);
}

/**
 * Create-only write: sets the key only when it is currently absent.
 * If the key already exists (valid or incompatible), returns the stored value
 * without modification.
 */
export async function createOnlyUserPreferenceJsonKey(
  db: Database,
  userId: string,
  key: string,
  value: unknown,
): Promise<CreateOnlyPreferenceResult> {
  assertUserPreferenceKey(key);
  const json = asJsonLiteral(value);

  await db.execute(sql`
    INSERT INTO user_preferences (user_id, settings_json)
    VALUES (${userId}::uuid, '{}'::jsonb)
    ON CONFLICT (user_id) DO NOTHING
  `);

  const updated = await db.execute<{ value: unknown }>(sql`
    UPDATE user_preferences
    SET settings_json = jsonb_set(
      coalesce(settings_json, '{}'::jsonb),
      ARRAY[${key}::text],
      ${json}::jsonb,
      true
    )
    WHERE user_id = ${userId}::uuid
      AND NOT (coalesce(settings_json, '{}'::jsonb) ? ${key}::text)
    RETURNING settings_json -> ${key}::text AS value
  `);

  const createdRow = updated.rows[0];
  if (createdRow) {
    return { status: "created", value: createdRow.value };
  }

  const existing = await readUserPreferenceJsonKey(db, userId, key);
  return { status: "exists", value: existing };
}

export async function readUserPreferenceJsonKey(
  db: Database,
  userId: string,
  key: string,
): Promise<unknown> {
  assertUserPreferenceKey(key);
  const row = await db.query.userPreferences.findFirst({
    where: eq(schema.userPreferences.userId, userId),
  });
  const settings = row?.settingsJson;
  if (!settings || typeof settings !== "object") return undefined;
  if (!(key in settings)) return undefined;
  return settings[key];
}

export async function userPreferenceJsonKeyExists(
  db: Database,
  userId: string,
  key: string,
): Promise<boolean> {
  assertUserPreferenceKey(key);
  const result = await db.execute<{ exists: boolean }>(sql`
    SELECT coalesce(settings_json, '{}'::jsonb) ? ${key}::text AS exists
    FROM user_preferences
    WHERE user_id = ${userId}::uuid
  `);
  return result.rows[0]?.exists === true;
}
