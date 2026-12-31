import { z } from "zod";
import { validateDisplayName } from "./user-identity.js";

export const PROFILE_VISIBILITY = {
  APP: "app",
  FOLLOWERS: "followers",
  PRIVATE: "private",
} as const;

export type ProfileVisibility =
  (typeof PROFILE_VISIBILITY)[keyof typeof PROFILE_VISIBILITY];

export const profileVisibilitySchema = z.enum([
  PROFILE_VISIBILITY.APP,
  PROFILE_VISIBILITY.FOLLOWERS,
  PROFILE_VISIBILITY.PRIVATE,
]);

export const profileDisplayNameSchema = z
  .string()
  .transform((v) => validateDisplayName(v))
  .refine((res) => res.ok, "Invalid display name")
  .transform((res) => res.normalized)
  .optional();

export const PROFILE_BIO_MAX = 500;

export const profileBioSchema = z
  .string()
  .max(PROFILE_BIO_MAX)
  .nullable()
  .optional();

/** Namespaced extension payload for future module profile sections. */
export type UserProfileJson = Record<string, unknown>;

export interface PublicUserProfile {
  id: string;
  displayName: string;
  discriminator: string;
  profileHandle: string;
  avatarUrl?: string;
  bio?: string | null;
  profileVisibility: ProfileVisibility;
  isOwner?: boolean;
}
