import type { FederationCapabilitiesV1, FederationEnvelopeV1 } from "./envelopes.js";
import type { ActorRef, ClubRef } from "./identities.js";

export interface FederationPolicyDecision {
  allowed: boolean;
  reason?:
    | "instance_disabled"
    | "club_disabled"
    | "user_opted_out"
    | "domain_blocked"
    | "unauthorized"
    | "revoked";
}

export interface FederationPolicyPort {
  evaluateOutbound(input: {
    actorUserId: string;
    clubId?: string;
    targetOrigin: string;
  }): Promise<FederationPolicyDecision>;
  evaluateInbound(input: {
    envelope: FederationEnvelopeV1;
  }): Promise<FederationPolicyDecision>;
}

export interface FederationClubAdapterPort {
  exportClubSummary(clubId: string): Promise<ClubRef | null>;
  applyInboundEnvelope(envelope: FederationEnvelopeV1): Promise<{
    accepted: boolean;
    duplicate?: boolean;
    reason?: string;
  }>;
}

export interface FederationDeliveryPort {
  enqueueOutbound(input: {
    targetOrigin: string;
    envelope: FederationEnvelopeV1;
  }): Promise<void>;
  getCapabilities(): Promise<FederationCapabilitiesV1>;
}

export interface FederationKeyStorePort {
  getLocalSigningKey(): Promise<{ keyId: string; publicKeyPem: string } | null>;
  resolvePeerPublicKey(
    origin: string,
    keyId: string,
  ): Promise<string | null>;
  getLocalActorRef(userId: string): Promise<ActorRef | null>;
}
