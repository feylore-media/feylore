/**
 * Font policy persistence.
 *
 * Font policy is stored in `system_settings` under key `fonts.policy.v1`.
 * See docs/FONTS.md §5 for the policy field reference.
 */

import { eq } from "drizzle-orm";
import type { Database } from "../../db/client.js";
import * as schema from "../../db/schema.js";
import {
  fontPolicySchema,
  DEFAULT_FONT_POLICY,
  type FontPolicy,
} from "../../../shared/fonts.js";

const FONT_POLICY_KEY = "fonts.policy.v1";

/**
 * Read the current font policy from system_settings.
 * Returns the default policy if no record has been written yet.
 */
export async function readFontPolicy(db: Database): Promise<FontPolicy> {
  const row = await db.query.systemSettings.findFirst({
    where: eq(schema.systemSettings.key, FONT_POLICY_KEY),
  });
  if (!row?.value) return { ...DEFAULT_FONT_POLICY };

  const parsed = fontPolicySchema.safeParse(row.value);
  if (!parsed.success) return { ...DEFAULT_FONT_POLICY };

  return parsed.data;
}

/**
 * Write an updated font policy to system_settings.
 * Performs a full replace (not a merge).
 */
export async function writeFontPolicy(
  db: Database,
  policy: FontPolicy,
): Promise<FontPolicy> {
  const validated = fontPolicySchema.parse(policy);
  const existing = await db.query.systemSettings.findFirst({
    where: eq(schema.systemSettings.key, FONT_POLICY_KEY),
  });
  if (existing) {
    await db
      .update(schema.systemSettings)
      .set({
        value: validated as unknown as Record<string, unknown>,
        updatedAt: new Date(),
      })
      .where(eq(schema.systemSettings.key, FONT_POLICY_KEY));
  } else {
    await db.insert(schema.systemSettings).values({
      key: FONT_POLICY_KEY,
      value: validated as unknown as Record<string, unknown>,
    });
  }
  return validated;
}
