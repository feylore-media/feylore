import { and, eq } from "drizzle-orm";
import type { Database } from "../../db/client.js";
import * as schema from "../../db/schema.js";
import { generateId } from "../../security/crypto.js";
import { decryptConfig, encryptConfig } from "../../security/secrets.js";
import {
  ForbiddenError,
  NotFoundError,
} from "../../../shared/errors.js";
import {
  CONNECTED_ACCOUNTS_AVAILABILITY_KEY,
  DEFAULT_SYNC_PREFERENCES,
  PERSONAL_INTEGRATION_PROVIDERS,
  syncPreferencesSchema,
  type ConnectedAccountPublic,
  type PersonalIntegrationProviderKey,
  type SyncPreferences,
} from "../../../shared/connected-accounts.js";
import type { z } from "zod";
import type {
  connectPersonalAccountSchema,
  updatePersonalAccountPrefsSchema,
} from "../../../shared/connected-accounts.js";

export interface DecryptedPersonalCredentials {
  accessToken: string;
  refreshToken?: string;
}

/**
 * Repository-wide Personal Connected Accounts service.
 *
 * Strict invariants:
 * - Every connection belongs exclusively to one Feylore user (user_id).
 * - Credentials are stored encrypted and NEVER returned in public DTOs, logs, or admin endpoints.
 * - Never copies, inherits, exposes, or falls back to/from instance metadata_providers credentials.
 * - Disabling a provider instance-wide suspends operation without deleting user connections or remote data.
 */
export class ConnectedAccountsService {
  constructor(
    private readonly db: Database,
    private readonly encryptionSecret: string,
  ) {}

  async getInstanceEnabledProviders(): Promise<
    PersonalIntegrationProviderKey[]
  > {
    const row = await this.db.query.systemSettings.findFirst({
      where: eq(
        schema.systemSettings.key,
        CONNECTED_ACCOUNTS_AVAILABILITY_KEY,
      ),
    });
    const raw = row?.value as { enabledProviders?: unknown } | undefined;
    if (Array.isArray(raw?.enabledProviders)) {
      return raw.enabledProviders.filter(
        (p): p is PersonalIntegrationProviderKey =>
          typeof p === "string" &&
          (PERSONAL_INTEGRATION_PROVIDERS as readonly string[]).includes(p),
      );
    }
    return [...PERSONAL_INTEGRATION_PROVIDERS];
  }

  async setInstanceEnabledProviders(
    enabledProviders: PersonalIntegrationProviderKey[],
  ): Promise<PersonalIntegrationProviderKey[]> {
    const unique = [...new Set(enabledProviders)];
    const existing = await this.db.query.systemSettings.findFirst({
      where: eq(
        schema.systemSettings.key,
        CONNECTED_ACCOUNTS_AVAILABILITY_KEY,
      ),
    });
    if (existing) {
      await this.db
        .update(schema.systemSettings)
        .set({
          value: { enabledProviders: unique },
          updatedAt: new Date(),
        })
        .where(
          eq(schema.systemSettings.key, CONNECTED_ACCOUNTS_AVAILABILITY_KEY),
        );
    } else {
      await this.db.insert(schema.systemSettings).values({
        key: CONNECTED_ACCOUNTS_AVAILABILITY_KEY,
        value: { enabledProviders: unique },
      });
    }
    // Intentionally does NOT delete user rows or remote data when disabling a provider.
    return unique;
  }

  async listForUser(userId: string): Promise<ConnectedAccountPublic[]> {
    const [rows, enabledProviders] = await Promise.all([
      this.db
        .select()
        .from(schema.connectedAccounts)
        .where(eq(schema.connectedAccounts.userId, userId)),
      this.getInstanceEnabledProviders(),
    ]);
    const enabledSet = new Set(enabledProviders);
    return rows.map((row) => this.toPublic(row, enabledSet));
  }

  async connectAccount(
    userId: string,
    input: z.infer<typeof connectPersonalAccountSchema>,
  ): Promise<ConnectedAccountPublic> {
    const enabledProviders = await this.getInstanceEnabledProviders();
    if (!enabledProviders.includes(input.providerKey)) {
      throw new ForbiddenError(
        `Personal integration "${input.providerKey}" is disabled by the instance administrator`,
      );
    }

    const encrypted = encryptConfig(this.encryptionSecret, {
      accessToken: input.accessToken,
      ...(input.refreshToken ? { refreshToken: input.refreshToken } : {}),
    });

    // Consent-first: every unspecified category defaults to "disabled"
    const syncPrefs = syncPreferencesSchema.parse({
      ...DEFAULT_SYNC_PREFERENCES,
      ...(input.syncPreferences ?? {}),
    });

    const existing = await this.db.query.connectedAccounts.findFirst({
      where: and(
        eq(schema.connectedAccounts.userId, userId),
        eq(schema.connectedAccounts.providerKey, input.providerKey),
      ),
    });

    const now = new Date();
    let saved: typeof schema.connectedAccounts.$inferSelect;
    if (existing) {
      const [updated] = await this.db
        .update(schema.connectedAccounts)
        .set({
          externalAccountId: input.externalAccountId ?? existing.externalAccountId,
          externalUsername: input.externalUsername ?? existing.externalUsername,
          encryptedCredentials: encrypted,
          syncPreferencesJson: syncPrefs,
          socialPublishEnabled: input.socialPublishEnabled,
          status: "active",
          lastError: null,
          updatedAt: now,
        })
        .where(eq(schema.connectedAccounts.id, existing.id))
        .returning();
      saved = updated!;
    } else {
      const [inserted] = await this.db
        .insert(schema.connectedAccounts)
        .values({
          id: generateId(),
          userId,
          providerKey: input.providerKey,
          externalAccountId: input.externalAccountId ?? null,
          externalUsername: input.externalUsername ?? null,
          encryptedCredentials: encrypted,
          syncPreferencesJson: syncPrefs,
          socialPublishEnabled: input.socialPublishEnabled,
          status: "active",
        })
        .returning();
      saved = inserted!;
    }

    return this.toPublic(saved, new Set(enabledProviders));
  }

  async updatePreferences(
    userId: string,
    providerKey: PersonalIntegrationProviderKey,
    input: z.infer<typeof updatePersonalAccountPrefsSchema>,
  ): Promise<ConnectedAccountPublic> {
    const existing = await this.db.query.connectedAccounts.findFirst({
      where: and(
        eq(schema.connectedAccounts.userId, userId),
        eq(schema.connectedAccounts.providerKey, providerKey),
      ),
    });
    if (!existing) throw new NotFoundError("Connected account not found");

    const currentPrefs = syncPreferencesSchema.parse({
      ...DEFAULT_SYNC_PREFERENCES,
      ...(existing.syncPreferencesJson ?? {}),
    });
    const nextPrefs = input.syncPreferences
      ? syncPreferencesSchema.parse({
          ...currentPrefs,
          ...input.syncPreferences,
        })
      : currentPrefs;

    const [updated] = await this.db
      .update(schema.connectedAccounts)
      .set({
        syncPreferencesJson: nextPrefs,
        ...(input.socialPublishEnabled !== undefined && {
          socialPublishEnabled: input.socialPublishEnabled,
        }),
        ...(input.status !== undefined && { status: input.status }),
        updatedAt: new Date(),
      })
      .where(eq(schema.connectedAccounts.id, existing.id))
      .returning();

    const enabledProviders = await this.getInstanceEnabledProviders();
    return this.toPublic(updated!, new Set(enabledProviders));
  }

  async disconnectAccount(
    userId: string,
    providerKey: PersonalIntegrationProviderKey,
  ): Promise<void> {
    const deleted = await this.db
      .delete(schema.connectedAccounts)
      .where(
        and(
          eq(schema.connectedAccounts.userId, userId),
          eq(schema.connectedAccounts.providerKey, providerKey),
        ),
      )
      .returning({ id: schema.connectedAccounts.id });
    if (deleted.length === 0) {
      throw new NotFoundError("Connected account not found");
    }
  }

  /**
   * Internal-only helper for authorized personal sync workers/routes.
   * NEVER reads or falls back to instance metadata_providers credentials.
   * Returns null if disabled instance-wide or paused/revoked by the user.
   */
  async getOperationalAccount(
    userId: string,
    providerKey: PersonalIntegrationProviderKey,
  ): Promise<{
    id: string;
    credentials: DecryptedPersonalCredentials;
    syncPreferences: SyncPreferences;
    socialPublishEnabled: boolean;
    cursors: Record<string, unknown>;
  } | null> {
    const enabled = await this.getInstanceEnabledProviders();
    if (!enabled.includes(providerKey)) {
      return null;
    }

    const row = await this.db.query.connectedAccounts.findFirst({
      where: and(
        eq(schema.connectedAccounts.userId, userId),
        eq(schema.connectedAccounts.providerKey, providerKey),
      ),
    });
    if (!row || row.status !== "active") {
      return null;
    }

    const decrypted = decryptConfig(
      this.encryptionSecret,
      row.encryptedCredentials,
    );
    const accessToken =
      typeof decrypted.accessToken === "string" ? decrypted.accessToken : "";
    if (!accessToken) return null;

    return {
      id: row.id,
      credentials: {
        accessToken,
        refreshToken:
          typeof decrypted.refreshToken === "string"
            ? decrypted.refreshToken
            : undefined,
      },
      syncPreferences: syncPreferencesSchema.parse({
        ...DEFAULT_SYNC_PREFERENCES,
        ...(row.syncPreferencesJson ?? {}),
      }),
      socialPublishEnabled: row.socialPublishEnabled,
      cursors: row.syncCursorsJson ?? {},
    };
  }

  async recordSyncOutcome(
    accountId: string,
    outcome: { cursors?: Record<string, unknown>; error?: string | null },
  ): Promise<void> {
    await this.db
      .update(schema.connectedAccounts)
      .set({
        lastSyncedAt: new Date(),
        lastError: outcome.error ?? null,
        ...(outcome.cursors ? { syncCursorsJson: outcome.cursors } : {}),
        updatedAt: new Date(),
      })
      .where(eq(schema.connectedAccounts.id, accountId));
  }

  private toPublic(
    row: typeof schema.connectedAccounts.$inferSelect,
    enabledSet: Set<PersonalIntegrationProviderKey>,
  ): ConnectedAccountPublic {
    const providerKey = row.providerKey as PersonalIntegrationProviderKey;
    return {
      id: row.id,
      providerKey,
      externalAccountId: row.externalAccountId,
      externalUsername: row.externalUsername,
      syncPreferences: syncPreferencesSchema.parse({
        ...DEFAULT_SYNC_PREFERENCES,
        ...(row.syncPreferencesJson ?? {}),
      }),
      socialPublishEnabled: row.socialPublishEnabled,
      status: row.status as ConnectedAccountPublic["status"],
      instanceEnabled: enabledSet.has(providerKey),
      lastSyncedAt: row.lastSyncedAt?.toISOString() ?? null,
      lastError: row.lastError,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
    };
  }
}
