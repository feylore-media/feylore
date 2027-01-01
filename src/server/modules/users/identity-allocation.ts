import { randomInt } from "node:crypto";
import { and, eq, ne, sql } from "drizzle-orm";
import type { Database } from "../../db/client.js";
import * as schema from "../../db/schema.js";
import { ConflictError, ValidationError } from "../../../shared/errors.js";
import {
  deriveProfileBaseSlug,
  DISCRIMINATOR_RE,
  foldDisplayName,
  validateDisplayName,
} from "../../../shared/user-identity.js";

export interface AllocatedUserIdentity {
  displayName: string;
  displayNameNormalized: string;
  discriminator: string;
  profileHandle: string;
}

export async function persistProfileHandleClaim(
  db: Pick<Database, "insert" | "update">,
  input: {
    userId: string;
    profileHandle: string;
    currentProfileHandle?: string | null;
  },
): Promise<void> {
  // Retire previous active claim if handle changed
  if (
    input.currentProfileHandle &&
    input.currentProfileHandle !== input.profileHandle
  ) {
    await db
      .update(schema.profileHandleClaims)
      .set({ isActive: false, retiredAt: new Date() })
      .where(
        and(
          eq(schema.profileHandleClaims.handle, input.currentProfileHandle),
          eq(schema.profileHandleClaims.claimantUserId, input.userId),
        ),
      );
  }

  // Upsert active claim for this user
  const now = new Date();
  await db
    .insert(schema.profileHandleClaims)
    .values({
      handle: input.profileHandle,
      claimantUserId: input.userId,
      isActive: true,
      claimedAt: now,
      retiredAt: null,
    })
    .onConflictDoUpdate({
      target: schema.profileHandleClaims.handle,
      set: {
        claimantUserId: input.userId,
        isActive: true,
        retiredAt: null,
      },
    });
}

/**
 * Deterministically allocates a display name's normalized form, collision-free
 * 4-digit discriminator, and hijack-proof `profile_handle` inside `profile_handle_claims`.
 *
 * Must be called inside a transaction or acquires a transaction-scoped advisory
 * lock per `baseSlug` + `displayNameNormalized`.
 *
 * When creating a new user row, pass `deferClaim: true` and call
 * `persistProfileHandleClaim` inside the same transaction after inserting into
 * `users` so `profile_handle_claims_claimant_user_id_fkey` is satisfied.
 */
export async function allocateUserIdentity(
  db: Pick<Database, "execute" | "select" | "insert" | "update" | "delete">,
  input: {
    userId: string;
    displayName: string;
    currentDiscriminator?: string | null;
    currentProfileHandle?: string | null;
    deferClaim?: boolean;
  },
): Promise<AllocatedUserIdentity> {
  const checked = validateDisplayName(input.displayName);
  if (!checked.ok) {
    throw new ValidationError(checked.error ?? "Invalid display name");
  }
  const displayName = checked.normalized;
  const displayNameNormalized = foldDisplayName(displayName);
  const baseSlug = deriveProfileBaseSlug(displayName);

  await db.execute(
    sql`SELECT pg_advisory_xact_lock(hashtext(${`user_ident:${baseSlug}`}))`,
  );
  await db.execute(
    sql`SELECT pg_advisory_xact_lock(hashtext(${`user_disc:${displayNameNormalized}`}))`,
  );

  // 1. Load occupied discriminators for this displayNameNormalized (excluding self)
  const existingUsers = await db
    .select({ discriminator: schema.users.discriminator })
    .from(schema.users)
    .where(
      and(
        eq(schema.users.displayNameNormalized, displayNameNormalized),
        ne(schema.users.id, input.userId),
      ),
    );
  const usedDiscriminators = new Set(existingUsers.map((r) => r.discriminator));

  // Also ensure `${baseSlug}-${disc}` has never been claimed by another user
  const existingSlugClaims = await db
    .select({
      handle: schema.profileHandleClaims.handle,
      claimantUserId: schema.profileHandleClaims.claimantUserId,
    })
    .from(schema.profileHandleClaims)
    .where(
      sql`${schema.profileHandleClaims.handle} LIKE ${`${baseSlug}-%`} OR ${schema.profileHandleClaims.handle} = ${baseSlug}`,
    );

  const baseClaim = existingSlugClaims.find((c) => c.handle === baseSlug);
  const otherClaimedSuffixes = new Set<string>();
  for (const c of existingSlugClaims) {
    if (
      c.claimantUserId !== input.userId &&
      c.handle.startsWith(`${baseSlug}-`)
    ) {
      const suffix = c.handle.slice(baseSlug.length + 1);
      if (DISCRIMINATOR_RE.test(suffix)) {
        otherClaimedSuffixes.add(suffix);
      }
    }
  }

  let discriminator = input.currentDiscriminator ?? null;
  if (
    !discriminator ||
    !DISCRIMINATOR_RE.test(discriminator) ||
    usedDiscriminators.has(discriminator) ||
    otherClaimedSuffixes.has(discriminator)
  ) {
    const available: string[] = [];
    for (let i = 1; i <= 9999; i++) {
      const candidate = String(i).padStart(4, "0");
      if (
        !usedDiscriminators.has(candidate) &&
        !otherClaimedSuffixes.has(candidate)
      ) {
        available.push(candidate);
      }
    }
    if (available.length === 0) {
      throw new ConflictError(
        "This display name has reached the maximum number of discriminators; please add a slight variation.",
      );
    }
    discriminator = available[randomInt(0, available.length)]!;
  }

  // 2. Determine hijack-proof profileHandle:
  //    `/u/<baseSlug>` is granted ONLY if unclaimed OR historically claimed solely by this user.
  const canUseBareSlug =
    !baseClaim || baseClaim.claimantUserId === input.userId;
  const profileHandle = canUseBareSlug
    ? baseSlug
    : `${baseSlug}-${discriminator}`;

  if (!input.deferClaim) {
    await persistProfileHandleClaim(db, {
      userId: input.userId,
      profileHandle,
      currentProfileHandle: input.currentProfileHandle,
    });
  }

  return {
    displayName,
    displayNameNormalized,
    discriminator,
    profileHandle,
  };
}
