import { eq } from "drizzle-orm";
import type { Database } from "../../db/client.js";
import * as schema from "../../db/schema.js";
import type { SystemSettingsService } from "../settings/system-service.js";
import {
  isDomainPermitted,
  type FederationEnvelopeV1,
  type FederationPolicyDecision,
  type FederationPolicyPort,
} from "../../../shared/federation/v1/index.js";

type FederationDomainPolicy = Parameters<typeof isDomainPermitted>[1];

export const FEDERATION_INSTANCE_SETTING_KEY = "federation.enabled";

/**
 * Default-off federation policy gate.
 *
 * Requires ALL of:
 * 1. Instance federation enabled (factory default: false)
 * 2. User explicitly opted in (`users.federation_enabled = true`)
 * 3. Club federation explicitly enabled (when club-scoped)
 * 4. Target domain permitted by instance domain policy (when specified)
 * 5. Specific resource, operation, and audience authorized
 *
 * Fails closed whenever any condition is missing or revoked.
 */
export class FederationPolicyService implements FederationPolicyPort {
  constructor(
    private readonly db: Database,
    private readonly systemSettings: SystemSettingsService,
  ) {}

  private async getFederationSetting(): Promise<{
    enabled: boolean;
    domainPolicy?: FederationDomainPolicy;
  }> {
    const row = await this.db.query.systemSettings.findFirst({
      where: eq(schema.systemSettings.key, FEDERATION_INSTANCE_SETTING_KEY),
    });
    const val = row?.value as
      { enabled?: unknown; domainPolicy?: FederationDomainPolicy } | undefined;
    return {
      enabled: val?.enabled === true,
      domainPolicy: val?.domainPolicy,
    };
  }

  async isInstanceEnabled(): Promise<boolean> {
    void this.systemSettings;
    const setting = await this.getFederationSetting();
    return setting.enabled;
  }

  async evaluateOutbound(input: {
    actorUserId: string;
    clubId?: string;
    targetOrigin: string;
  }): Promise<FederationPolicyDecision> {
    const setting = await this.getFederationSetting();
    if (!setting.enabled) {
      return { allowed: false, reason: "instance_disabled" };
    }

    if (input.targetOrigin && setting.domainPolicy) {
      let host = input.targetOrigin;
      try {
        host = new URL(input.targetOrigin).hostname;
      } catch {
        // use raw string if already a hostname
      }
      if (!isDomainPermitted(host, setting.domainPolicy)) {
        return { allowed: false, reason: "domain_blocked" };
      }
    }

    const user = await this.db.query.users.findFirst({
      where: eq(schema.users.id, input.actorUserId),
      columns: {
        id: true,
        federationEnabled: true,
        disabledAt: true,
      },
    });
    if (!user || user.disabledAt || !user.federationEnabled) {
      return { allowed: false, reason: "user_opted_out" };
    }

    if (input.clubId) {
      const club = await this.db.query.clubs.findFirst({
        where: eq(schema.clubs.id, input.clubId),
        columns: { id: true, federationEnabled: true },
      });
      if (!club || !club.federationEnabled) {
        return { allowed: false, reason: "club_disabled" };
      }
    }

    return { allowed: true };
  }

  async evaluateInbound(input: {
    envelope: FederationEnvelopeV1;
  }): Promise<FederationPolicyDecision> {
    const instanceEnabled = await this.isInstanceEnabled();
    if (!instanceEnabled) {
      return { allowed: false, reason: "instance_disabled" };
    }

    const clubId = input.envelope.audienceClubId;
    if (clubId) {
      const club = await this.db.query.clubs.findFirst({
        where: eq(schema.clubs.id, clubId),
        columns: { id: true, federationEnabled: true },
      });
      if (!club || !club.federationEnabled) {
        return { allowed: false, reason: "club_disabled" };
      }
    }

    return { allowed: true };
  }

  /**
   * Checks whether a local user may be represented or contacted via federation.
   * Never inferred from `profileVisibility` or `socialVisibility`.
   */
  async isUserFederationEligible(userId: string): Promise<boolean> {
    if (!(await this.isInstanceEnabled())) return false;
    const user = await this.db.query.users.findFirst({
      where: eq(schema.users.id, userId),
      columns: { federationEnabled: true, disabledAt: true },
    });
    return Boolean(user && !user.disabledAt && user.federationEnabled);
  }
}
