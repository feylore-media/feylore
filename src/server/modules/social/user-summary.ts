import { eq, inArray } from "drizzle-orm";
import type { Database } from "../../db/client.js";
import * as schema from "../../db/schema.js";
import { normalizeProfileCosmetics } from "../../../shared/profile-cosmetics.js";
import { userAvatarUrl } from "../../../shared/user-identity.js";
import type { SocialUserSummary } from "../../../shared/social.js";

/**
 * Batch-load public social user summaries by ID, filtering out disabled accounts
 * unless `includeDisabled` is set.
 */
export async function loadSocialUserSummaries(
  db: Database,
  userIds: string[],
): Promise<Map<string, SocialUserSummary>> {
  const unique = [...new Set(userIds)];
  const map = new Map<string, SocialUserSummary>();
  if (unique.length === 0) return map;

  const rows = await db
    .select({
      id: schema.users.id,
      displayName: schema.users.displayName,
      discriminator: schema.users.discriminator,
      profileHandle: schema.users.profileHandle,
      avatarFileId: schema.users.avatarFileId,
      pronouns: schema.userProfiles.pronouns,
      cosmetics: schema.userProfiles.cosmetics,
      disabledAt: schema.users.disabledAt,
    })
    .from(schema.users)
    .leftJoin(
      schema.userProfiles,
      eq(schema.userProfiles.userId, schema.users.id),
    )
    .where(inArray(schema.users.id, unique));

  for (const row of rows) {
    if (row.disabledAt) continue;
    map.set(row.id, {
      id: row.id,
      displayName: row.displayName,
      discriminator: row.discriminator,
      profileHandle: row.profileHandle,
      avatarUrl: row.avatarFileId
        ? userAvatarUrl(row.id, row.avatarFileId)
        : null,
      pronouns: row.pronouns ?? null,
      cosmetics: normalizeProfileCosmetics(row.cosmetics),
    });
  }
  return map;
}
