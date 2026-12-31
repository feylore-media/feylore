import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { and, desc, eq, isNull } from "drizzle-orm";
import type { Database } from "../../db/client.js";
import * as schema from "../../db/schema.js";
import { generateId } from "../../security/crypto.js";
import { decryptConfig, encryptConfig } from "../../security/secrets.js";
import { NotFoundError } from "../../../shared/errors.js";

export interface ClientAppCredentialPublic {
  id: string;
  clientType: string;
  label: string;
  clientLogin: string;
  lastUsedAt: string | null;
  revokedAt: string | null;
  createdAt: string;
}

export interface CreatedClientAppCredential extends ClientAppCredentialPublic {
  /** Shown ONCE at creation time; never returned again. */
  appPassword: string;
}

/**
 * Manages revocable, user-scoped encrypted client app passwords for external
 * music players (OpenSubsonic / Subsonic). Primary account passwords are NEVER
 * stored in recoverable form or accepted by Subsonic token authentication.
 */
export class ClientAppCredentialsService {
  constructor(
    private readonly db: Database,
    private readonly encryptionSecret: string,
  ) {}

  async listForUser(userId: string): Promise<ClientAppCredentialPublic[]> {
    const rows = await this.db
      .select()
      .from(schema.clientAppCredentials)
      .where(eq(schema.clientAppCredentials.userId, userId))
      .orderBy(desc(schema.clientAppCredentials.createdAt));

    return rows.map((r) => ({
      id: r.id,
      clientType: r.clientType,
      label: r.label,
      clientLogin: r.clientLogin,
      lastUsedAt: r.lastUsedAt?.toISOString() ?? null,
      revokedAt: r.revokedAt?.toISOString() ?? null,
      createdAt: r.createdAt.toISOString(),
    }));
  }

  async createForUser(
    userId: string,
    clientLoginInput: string | undefined,
    input: { label: string; clientType?: string; clientLogin?: string },
  ): Promise<CreatedClientAppCredential> {
    const appPassword = randomBytes(18).toString("base64url");
    const encryptedSecret = encryptConfig(this.encryptionSecret, {
      secret: appPassword,
    });
    const rawLogin = (input.clientLogin ?? clientLoginInput ?? "").trim();
    const clientLogin =
      rawLogin.length > 0 ? rawLogin : `fl_${randomBytes(4).toString("hex")}`;
    const [row] = await this.db
      .insert(schema.clientAppCredentials)
      .values({
        id: generateId(),
        userId,
        clientType: input.clientType ?? "opensubsonic",
        label: input.label,
        clientLogin,
        encryptedSecret,
      })
      .returning();

    return {
      id: row!.id,
      clientType: row!.clientType,
      label: row!.label,
      clientLogin: row!.clientLogin,
      lastUsedAt: null,
      revokedAt: null,
      createdAt: row!.createdAt.toISOString(),
      appPassword,
    };
  }

  async revokeForUser(userId: string, credentialId: string): Promise<void> {
    const updated = await this.db
      .update(schema.clientAppCredentials)
      .set({ revokedAt: new Date() })
      .where(
        and(
          eq(schema.clientAppCredentials.id, credentialId),
          eq(schema.clientAppCredentials.userId, userId),
        ),
      )
      .returning({ id: schema.clientAppCredentials.id });
    if (updated.length === 0) {
      throw new NotFoundError("Client credential not found");
    }
  }

  /**
   * Verifies OpenSubsonic / Subsonic credentials (`u` + `t` + `s`, or `u` + `p` / `enc:<hex>`).
   * Returns `{ userId, credentialId }` if valid, or `null` otherwise.
   */
  async verifyOpenSubsonic(params: {
    u?: string;
    t?: string;
    s?: string;
    p?: string;
  }): Promise<{ userId: string; credentialId: string } | null> {
    const username = params.u?.trim();
    if (!username) return null;

    const candidates = await this.db
      .select()
      .from(schema.clientAppCredentials)
      .where(
        and(
          eq(schema.clientAppCredentials.clientType, "opensubsonic"),
          eq(schema.clientAppCredentials.clientLogin, username),
          isNull(schema.clientAppCredentials.revokedAt),
        ),
      );

    if (candidates.length === 0) return null;

    let decodedPassword: string | null = null;
    if (typeof params.p === "string" && params.p.length > 0) {
      if (params.p.startsWith("enc:")) {
        try {
          decodedPassword = Buffer.from(params.p.slice(4), "hex").toString(
            "utf8",
          );
        } catch {
          return null;
        }
      } else {
        decodedPassword = params.p;
      }
    }

    for (const row of candidates) {
      const decrypted = decryptConfig(
        this.encryptionSecret,
        row.encryptedSecret,
      );
      const secret =
        typeof decrypted.secret === "string" ? decrypted.secret : "";
      if (!secret) continue;

      let matched = false;
      if (params.t && params.s) {
        const expected = createHash("md5")
          .update(secret + params.s, "utf8")
          .digest("hex");
        const a = Buffer.from(expected, "utf8");
        const b = Buffer.from(params.t.toLowerCase(), "utf8");
        if (a.length === b.length && timingSafeEqual(a, b)) {
          matched = true;
        }
      } else if (decodedPassword !== null) {
        const a = Buffer.from(secret, "utf8");
        const b = Buffer.from(decodedPassword, "utf8");
        if (a.length === b.length && timingSafeEqual(a, b)) {
          matched = true;
        }
      }

      if (matched) {
        await this.db
          .update(schema.clientAppCredentials)
          .set({ lastUsedAt: new Date() })
          .where(eq(schema.clientAppCredentials.id, row.id));
        return { userId: row.userId, credentialId: row.id };
      }
    }

    return null;
  }

  /**
   * Verifies HTTP Basic client credentials for external sync protocols such as
   * gPodder API v2 (`clientType: "gpodder"`). Primary account passwords are
   * never accepted here.
   */
  async verifyClientPassword(
    clientType: "opensubsonic" | "gpodder" | "iptv" | "opds" | "kosync",
    username: string,
    password: string,
  ): Promise<{ userId: string; credentialId: string } | null> {
    const cleanUser = username.trim();
    if (!cleanUser || !password) return null;

    const candidates = await this.db
      .select()
      .from(schema.clientAppCredentials)
      .where(
        and(
          eq(schema.clientAppCredentials.clientType, clientType),
          eq(schema.clientAppCredentials.clientLogin, cleanUser),
          isNull(schema.clientAppCredentials.revokedAt),
        ),
      );

    for (const row of candidates) {
      const decrypted = decryptConfig(
        this.encryptionSecret,
        row.encryptedSecret,
      );
      const secret =
        typeof decrypted.secret === "string" ? decrypted.secret : "";
      if (!secret) continue;
      const a = Buffer.from(secret, "utf8");
      const b = Buffer.from(password, "utf8");
      if (a.length === b.length && timingSafeEqual(a, b)) {
        await this.db
          .update(schema.clientAppCredentials)
          .set({ lastUsedAt: new Date() })
          .where(eq(schema.clientAppCredentials.id, row.id));
        return { userId: row.userId, credentialId: row.id };
      }
    }

    return null;
  }
}
