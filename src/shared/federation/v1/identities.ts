import { z } from "zod";

export const FEDERATION_PROTOCOL_VERSION = "1.0" as const;

export const SOCIAL_VISIBILITIES = ["private", "local", "federated"] as const;
export type SocialVisibility = (typeof SOCIAL_VISIBILITIES)[number];

/**
 * Validates canonical HTTPS federation origins. Rejects plain HTTP,
 * localhost, userinfo, query/fragment, and non-standard loopback forms.
 */
export const httpsOriginSchema = z
  .string()
  .url()
  .refine((raw) => {
    try {
      const url = new URL(raw);
      if (url.protocol !== "https:") return false;
      if (url.username || url.password) return false;
      if (url.pathname !== "/" || url.search || url.hash) return false;
      const host = url.hostname.toLowerCase();
      if (
        host === "localhost" ||
        host === "127.0.0.1" ||
        host === "::1" ||
        host === "[::1]" ||
        host.endsWith(".localhost")
      ) {
        return false;
      }
      return true;
    } catch {
      return false;
    }
  }, "Federation origin must be a canonical https:// origin without localhost or credentials")
  .transform((raw) => new URL(raw).origin.toLowerCase());

export const actorRefSchema = z
  .object({
    actorId: z.string().min(1).max(128),
    instanceId: z.string().min(1).max(128),
    origin: httpsOriginSchema,
    username: z.string().min(1).max(64),
    displayName: z.string().min(1).max(120).optional(),
  })
  .strict();

export type ActorRef = z.infer<typeof actorRefSchema>;

export const clubRefSchema = z
  .object({
    clubId: z.string().min(1).max(128),
    hostOrigin: httpsOriginSchema,
    name: z.string().min(1).max(200).optional(),
  })
  .strict();

export type ClubRef = z.infer<typeof clubRefSchema>;

export const resourceRefSchema = z
  .object({
    resourceType: z.enum([
      "club",
      "club_membership",
      "club_invitation",
      "club_schedule",
      "club_discussion",
      "club_activity",
    ]),
    resourceId: z.string().min(1).max(128),
    hostOrigin: httpsOriginSchema,
    revision: z.number().int().min(1),
  })
  .strict();

export type ResourceRef = z.infer<typeof resourceRefSchema>;

export function formatQualifiedHandle(
  username: string,
  originOrHost: string,
): string {
  const bare = username.trim().replace(/^@+/, "").toLowerCase();
  const host = originOrHost.startsWith("https://")
    ? new URL(originOrHost).hostname.toLowerCase()
    : originOrHost.trim().toLowerCase();
  return `@${bare}@${host}`;
}
