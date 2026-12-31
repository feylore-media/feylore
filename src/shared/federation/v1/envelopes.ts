import { z } from "zod";
import {
  FEDERATION_PROTOCOL_VERSION,
  actorRefSchema,
  clubRefSchema,
  httpsOriginSchema,
  resourceRefSchema,
} from "./identities.js";
import { federatedMediaRefSchema } from "./media-ref.js";

export const FEDERATION_EVENT_TYPES = [
  "club.membership.updated",
  "club.invitation.issued",
  "club.schedule.updated",
  "club.discussion.published",
  "club.activity.shared",
  "federation.revocation.issued",
] as const;

export type FederationEventType = (typeof FEDERATION_EVENT_TYPES)[number];

export const federationCapabilitiesSchema = z
  .object({
    protocolVersion: z.literal(FEDERATION_PROTOCOL_VERSION),
    softwareName: z.string().min(1).max(64),
    softwareVersion: z.string().min(1).max(64),
    capabilities: z
      .array(
        z.enum([
          "clubs.membership",
          "clubs.invitations",
          "clubs.schedules",
          "clubs.discussions",
          "clubs.activity",
        ]),
      )
      .min(1),
  })
  .strict();

export type FederationCapabilitiesV1 = z.infer<
  typeof federationCapabilitiesSchema
>;

const membershipPayloadSchema = z
  .object({
    club: clubRefSchema,
    member: actorRefSchema,
    role: z.enum(["owner", "moderator", "member"]),
    status: z.enum(["active", "left", "removed", "banned"]),
  })
  .strict();

const invitationPayloadSchema = z
  .object({
    invitationId: z.string().min(1).max(128),
    club: clubRefSchema,
    inviter: actorRefSchema,
    invitee: actorRefSchema,
    status: z.enum(["pending", "accepted", "revoked", "expired"]),
    expiresAt: z.string().datetime(),
  })
  .strict();

const schedulePayloadSchema = z
  .object({
    club: clubRefSchema,
    scheduleId: z.string().min(1).max(128),
    title: z.string().min(1).max(300),
    media: federatedMediaRefSchema.optional(),
    startsAt: z.string().datetime(),
    endsAt: z.string().datetime().optional(),
  })
  .strict();

const discussionPayloadSchema = z
  .object({
    club: clubRefSchema,
    topicId: z.string().min(1).max(128),
    postId: z.string().min(1).max(128).optional(),
    author: actorRefSchema,
    title: z.string().min(1).max(300).optional(),
    body: z.string().min(1).max(10_000),
    spoilerProtected: z.boolean().default(false),
    media: federatedMediaRefSchema.optional(),
  })
  .strict();

const sharedActivityPayloadSchema = z
  .object({
    club: clubRefSchema,
    actor: actorRefSchema,
    kind: z.enum(["checkin", "quote_excerpt", "selection_completed"]),
    excerpt: z.string().min(1).max(1000).optional(),
    media: federatedMediaRefSchema.optional(),
    spoilerProtected: z.boolean().default(false),
  })
  .strict();

const revocationPayloadSchema = z
  .object({
    targetType: z.enum(["actor", "club", "membership", "resource"]),
    targetId: z.string().min(1).max(128),
    authzRevision: z.number().int().min(1),
    reason: z.enum(["opt_out", "removed", "banned", "deleted", "key_rotated"]),
  })
  .strict();

export const federationEnvelopeV1Schema = z.discriminatedUnion("eventType", [
  z
    .object({
      protocolVersion: z.literal(FEDERATION_PROTOCOL_VERSION),
      eventId: z.string().min(1).max(128),
      eventType: z.literal("club.membership.updated"),
      actor: actorRefSchema,
      authoritativeInstance: httpsOriginSchema,
      resource: resourceRefSchema,
      audienceClubId: z.string().min(1).max(128),
      idempotencyKey: z.string().min(8).max(128),
      nonce: z.string().min(16).max(128),
      issuedAt: z.string().datetime(),
      payload: membershipPayloadSchema,
    })
    .strict(),
  z
    .object({
      protocolVersion: z.literal(FEDERATION_PROTOCOL_VERSION),
      eventId: z.string().min(1).max(128),
      eventType: z.literal("club.invitation.issued"),
      actor: actorRefSchema,
      authoritativeInstance: httpsOriginSchema,
      resource: resourceRefSchema,
      audienceClubId: z.string().min(1).max(128),
      idempotencyKey: z.string().min(8).max(128),
      nonce: z.string().min(16).max(128),
      issuedAt: z.string().datetime(),
      payload: invitationPayloadSchema,
    })
    .strict(),
  z
    .object({
      protocolVersion: z.literal(FEDERATION_PROTOCOL_VERSION),
      eventId: z.string().min(1).max(128),
      eventType: z.literal("club.schedule.updated"),
      actor: actorRefSchema,
      authoritativeInstance: httpsOriginSchema,
      resource: resourceRefSchema,
      audienceClubId: z.string().min(1).max(128),
      idempotencyKey: z.string().min(8).max(128),
      nonce: z.string().min(16).max(128),
      issuedAt: z.string().datetime(),
      payload: schedulePayloadSchema,
    })
    .strict(),
  z
    .object({
      protocolVersion: z.literal(FEDERATION_PROTOCOL_VERSION),
      eventId: z.string().min(1).max(128),
      eventType: z.literal("club.discussion.published"),
      actor: actorRefSchema,
      authoritativeInstance: httpsOriginSchema,
      resource: resourceRefSchema,
      audienceClubId: z.string().min(1).max(128),
      idempotencyKey: z.string().min(8).max(128),
      nonce: z.string().min(16).max(128),
      issuedAt: z.string().datetime(),
      payload: discussionPayloadSchema,
    })
    .strict(),
  z
    .object({
      protocolVersion: z.literal(FEDERATION_PROTOCOL_VERSION),
      eventId: z.string().min(1).max(128),
      eventType: z.literal("club.activity.shared"),
      actor: actorRefSchema,
      authoritativeInstance: httpsOriginSchema,
      resource: resourceRefSchema,
      audienceClubId: z.string().min(1).max(128),
      idempotencyKey: z.string().min(8).max(128),
      nonce: z.string().min(16).max(128),
      issuedAt: z.string().datetime(),
      payload: sharedActivityPayloadSchema,
    })
    .strict(),
  z
    .object({
      protocolVersion: z.literal(FEDERATION_PROTOCOL_VERSION),
      eventId: z.string().min(1).max(128),
      eventType: z.literal("federation.revocation.issued"),
      actor: actorRefSchema,
      authoritativeInstance: httpsOriginSchema,
      resource: resourceRefSchema,
      audienceClubId: z.string().min(1).max(128).optional(),
      idempotencyKey: z.string().min(8).max(128),
      nonce: z.string().min(16).max(128),
      issuedAt: z.string().datetime(),
      payload: revocationPayloadSchema,
    })
    .strict(),
]);

export type FederationEnvelopeV1 = z.infer<typeof federationEnvelopeV1Schema>;
