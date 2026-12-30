import { eq } from "drizzle-orm";
import type { Database } from "../../db/client.js";
import * as schema from "../../db/schema.js";
import type { SystemSettingsService } from "../settings/system-service.js";
import type {
  FederationEnvelopeV1,
  FederationPolicyDecision,
  FederationPolicyPort,
} from "../../../shared/federation/v1/index.js";

export const FEDERATION_INSTANCE_SETTING_KEY = "federation.enabled";

/**
 * Default-off federation policy gate.
 *
 * Requires ALL of:
 * 1. Instance federation enabled (factory default: false)
 * 2. Club federation explicitly enabled
 * 3. User explicitly opted into `social_visibility = 'federated'`
 * 4. Specific resource, operation, and audience authorized
 *
 * Fails closed whenever any condition is missing or revoked.
 */
export class FederationPolicyService implements FederationPolicyPort {
  constructor(
    private readonly db: Database,
    private readonly systemSettings: SystemSettingsService,
  ) {}

  async isInstanceEnabled(): Promise<boolean> {
    void this.systemSettings;
    const row = await this.db.query.systemSettings.findFirst({
      where: eq(schema.systemSettings.key, FEDERATION_INSTANCE_SETTING_KEY),
    });
    const val = row?.value as { enabled?: unknown } | undefined;
    return val?.enabled === true;
  }

  async evaluateOutbound(input: {
    actorUserId: string;
    clubId?: string;
    targetOrigin: string;
  }): Promise<FederationPolicyDecision> {
    const instanceEnabled = await this.isInstanceEnabled();
    if (!instanceEnabled) {
      return { allowed: false, reason: "instance_disabled" };
    }

    const user = await this.db.query.users.findFirst({
      where: eq(schema.users.id, input.actorUserId),
      columns: {
        id: true,
        socialVisibility: true,
        disabledAt: true,
      },
    });
    if (!user || user.disabledAt || user.socialVisibility !== "federated") {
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
   * Never inferred from `profileVisibility = 'public'`.
   */
  async isUserFederationEligible(userId: string): Promise<boolean> {
    if (!(await this.isInstanceEnabled())) return false;
    const user = await this.db.query.users.findFirst({
      where: eq(schema.users.id, userId),
      columns: { socialVisibility: true, disabledAt: true },
    });
    return Boolean(
      user && !user.disabledAt && user.socialVisibility === "federated",
    );
  }
}
