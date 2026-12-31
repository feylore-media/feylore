import { and, eq, or, sql } from "drizzle-orm";
import path from "node:path";
import type { Database } from "../../db/client.js";
import * as schema from "../../db/schema.js";
import {
  ForbiddenError,
  NotFoundError,
  ValidationError,
} from "../../../shared/errors.js";
import {
  stripRasterImageMetadata,
  validateImageUpload,
} from "../../security/image-upload.js";
import {
  PROFILE_VISIBILITY,
  type ProfileVisibility,
  type PublicUserProfile,
} from "../../../shared/profile.js";
import {
  normalizeProfileCosmetics,
  type ProfileCosmetics,
} from "../../../shared/profile-cosmetics.js";
import type { FileService } from "../files/service.js";
import { generateId } from "../../security/crypto.js";
import { allocateUserIdentity } from "./identity-allocation.js";
import { setUserPreferenceJsonKey } from "../settings/user-preference-json.js";

const AVATAR_MAX_BYTES = 2 * 1024 * 1024;
const AVATAR_MAX_DIMENSION = 2048;

export class ProfileService {
  constructor(
    private readonly db: Database,
    private readonly files: FileService,
  ) {}

  async findById(userId: string) {
    return this.db.query.users.findFirst({
      where: eq(schema.users.id, userId),
    });
  }

  /**
   * Deterministic O(1) profile handle resolution via `profile_handle_claims`.
   * Never reassigns handles across users or silently misidentifies a renamed/deleted user.
   */
  async resolveProfileHandle(handle: string): Promise<{
    user: typeof schema.users.$inferSelect;
    canonicalHandle: string;
    redirected: boolean;
  } | null> {
    const normalized = handle.trim().toLowerCase();
    if (!normalized) return null;
    const claim = await this.db.query.profileHandleClaims.findFirst({
      where: eq(schema.profileHandleClaims.handle, normalized),
    });
    if (!claim || !claim.claimantUserId) return null;
    const user = await this.findById(claim.claimantUserId);
    if (!user) return null;
    return {
      user,
      canonicalHandle: user.profileHandle,
      redirected: !claim.isActive && user.profileHandle !== normalized,
    };
  }

  async isBlockedBetween(userA: string, userB: string): Promise<boolean> {
    if (userA === userB) return false;
    const block = await this.db.query.userBlocks.findFirst({
      where: or(
        and(
          eq(schema.userBlocks.blockerUserId, userA),
          eq(schema.userBlocks.blockedUserId, userB),
        ),
        and(
          eq(schema.userBlocks.blockerUserId, userB),
          eq(schema.userBlocks.blockedUserId, userA),
        ),
      ),
      columns: { blockerUserId: true },
    });
    return Boolean(block);
  }

  async usersShareClub(userIdA: string, userIdB: string): Promise<boolean> {
    const rows = await this.db.execute(
      sql`SELECT 1 FROM club_members a INNER JOIN club_members b ON a.club_id = b.club_id WHERE a.user_id = ${userIdA}::uuid AND b.user_id = ${userIdB}::uuid LIMIT 1`,
    );
    return rows.rows.length > 0;
  }

  async canViewProfileAsync(
    subject: typeof schema.users.$inferSelect,
    viewerId: string | null,
  ): Promise<boolean> {
    if (viewerId === subject.id) return true;
    if (subject.disabledAt) return false;
    if (subject.profileVisibility === PROFILE_VISIBILITY.PRIVATE) return false;
    if (!viewerId) return false;
    if (await this.isBlockedBetween(subject.id, viewerId)) return false;
    if (subject.profileVisibility === PROFILE_VISIBILITY.APP) return true;
    if (subject.profileVisibility === PROFILE_VISIBILITY.FOLLOWERS) {
      const follow = await this.db.query.userFollows.findFirst({
        where: and(
          eq(schema.userFollows.followerUserId, viewerId),
          eq(schema.userFollows.followedUserId, subject.id),
        ),
        columns: { followedUserId: true },
      });
      return Boolean(follow);
    }
    return false;
  }

  avatarUrl(
    avatarFileId: string | null | undefined,
    userId?: string,
  ): string | undefined {
    if (!avatarFileId || !userId) return undefined;
    return `/api/v1/users/${encodeURIComponent(userId)}/avatar?v=${encodeURIComponent(avatarFileId)}`;
  }

  selfAvatarUrl(avatarFileId: string | null | undefined): string | undefined {
    if (!avatarFileId) return undefined;
    return `/api/v1/auth/me/avatar?v=${encodeURIComponent(avatarFileId)}`;
  }

  toPublicProfile(
    user: typeof schema.users.$inferSelect,
    _viewerId: string | null,
    isOwner: boolean,
  ): PublicUserProfile {
    return {
      id: user.id,
      displayName: user.displayName,
      discriminator: user.discriminator,
      profileHandle: user.profileHandle,
      avatarUrl: isOwner
        ? this.selfAvatarUrl(user.avatarFileId)
        : this.avatarUrl(user.avatarFileId, user.id),
      bio: user.bio,
      profileVisibility: user.profileVisibility as ProfileVisibility,
      isOwner,
    };
  }

  async getPublicProfile(userId: string, viewerId: string | null) {
    const user = await this.findById(userId);
    if (!user) throw new NotFoundError("Profile not found");

    const isOwner = viewerId === user.id;
    const canView = await this.canViewProfileAsync(user, viewerId);
    if (!canView) throw new NotFoundError("Profile not found");

    return this.toPublicProfile(user, viewerId, isOwner);
  }

  private async deleteManagedFileBestEffort(fileId: string | null | undefined) {
    if (!fileId) return;
    try {
      await this.files.deleteFile(fileId);
    } catch {
      // Ignore cleanup errors if the old file was already removed or unavailable.
    }
  }

  async updateProfile(
    userId: string,
    input: {
      displayName?: string;
      locale?: string;
      bio?: string | null;
      profileVisibility?: ProfileVisibility;
      socialVisibility?: "private" | "local" | "federated";
      federationEnabled?: boolean;
      avatarFileId?: string | null;
      profileJson?: Record<string, unknown>;
    },
    options?: { allowAvatarFileId?: boolean },
  ) {
    const existing = await this.db.query.users.findFirst({
      where: eq(schema.users.id, userId),
    });
    if (!existing) return undefined;

    const updates: Partial<typeof schema.users.$inferInsert> = {
      updatedAt: new Date(),
    };
    if (input.displayName !== undefined) {
      const ident = await allocateUserIdentity(this.db, {
        userId,
        displayName: input.displayName,
        currentDiscriminator: existing.discriminator,
        currentProfileHandle: existing.profileHandle,
      });
      updates.displayName = ident.displayName;
      updates.displayNameNormalized = ident.displayNameNormalized;
      updates.discriminator = ident.discriminator;
      updates.profileHandle = ident.profileHandle;
    }
    if (input.locale !== undefined) {
      updates.locale = input.locale;
      await setUserPreferenceJsonKey(
        this.db,
        userId,
        "followInstanceLocale",
        false,
      );
    }
    if (input.bio !== undefined) updates.bio = input.bio;
    if (input.profileVisibility !== undefined) {
      updates.profileVisibility = input.profileVisibility;
    }
    if (input.socialVisibility !== undefined) {
      updates.socialVisibility = input.socialVisibility;
    }
    if (
      input.federationEnabled !== undefined &&
      input.federationEnabled !== existing.federationEnabled
    ) {
      updates.federationEnabled = input.federationEnabled;
      updates.federationAuthzRevision = existing.federationAuthzRevision + 1;
    }
    if (input.profileJson !== undefined)
      updates.profileJson = input.profileJson;

    let supersededAvatarFileId: string | null = null;
    if (input.avatarFileId !== undefined) {
      if (input.avatarFileId === null) {
        if (existing.avatarFileId) {
          supersededAvatarFileId = existing.avatarFileId;
        }
        updates.avatarFileId = null;
      } else if (
        options?.allowAvatarFileId ||
        input.avatarFileId === existing.avatarFileId
      ) {
        await this.files.getFile(input.avatarFileId);
        if (
          existing.avatarFileId &&
          existing.avatarFileId !== input.avatarFileId
        ) {
          supersededAvatarFileId = existing.avatarFileId;
        }
        updates.avatarFileId = input.avatarFileId;
      } else {
        throw new ForbiddenError(
          "Avatar images must be uploaded through the avatar upload endpoint",
        );
      }
    }

    if (Object.keys(updates).length <= 1) {
      throw new ValidationError("No fields to update");
    }

    await this.db
      .update(schema.users)
      .set(updates)
      .where(eq(schema.users.id, userId));

    if (supersededAvatarFileId) {
      await this.deleteManagedFileBestEffort(supersededAvatarFileId);
    }

    return this.db.query.users.findFirst({
      where: eq(schema.users.id, userId),
    });
  }

  async uploadAvatar(
    userId: string,
    data: Buffer,
    _declaredMediaType?: string,
  ) {
    const validated = validateImageUpload(data, {
      label: "Avatar",
      maxBytes: AVATAR_MAX_BYTES,
      maxWidth: AVATAR_MAX_DIMENSION,
      maxHeight: AVATAR_MAX_DIMENSION,
    });

    const storageLocationId = await this.files.getManagedStorageLocationId();
    if (!storageLocationId) {
      throw new ValidationError("Managed storage is not configured");
    }

    const relativePath = path.posix.join(
      "avatars",
      userId,
      `${generateId()}${validated.extension}`,
    );

    const sanitizedData = stripRasterImageMetadata(data, validated.mediaType);
    const fileId = await this.files.storeDerivedFile({
      storageLocationId,
      relativePath,
      data: sanitizedData,
      mediaType: validated.mediaType,
    });

    await this.updateProfile(
      userId,
      { avatarFileId: fileId },
      { allowAvatarFileId: true },
    );
    return fileId;
  }

  async removeAvatar(userId: string) {
    return this.updateProfile(userId, { avatarFileId: null });
  }

  async getSelfProfile(user: typeof schema.users.$inferSelect): Promise<
    PublicUserProfile & {
      email: string;
      locale: string;
      profileJson: Record<string, unknown>;
      cosmetics?: ProfileCosmetics | null;
    }
  > {
    const extended = await this.db.query.userProfiles.findFirst({
      where: eq(schema.userProfiles.userId, user.id),
    });
    return {
      ...this.toPublicProfile(user, user.id, true),
      email: user.email,
      locale: user.locale,
      profileJson: user.profileJson ?? {},
      cosmetics: normalizeProfileCosmetics(extended?.cosmetics),
    };
  }
}
