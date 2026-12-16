# Authentication

Feylore supports **local email/password** and **OpenID Connect (OIDC)** authentication. Both paths converge on the same application session model: an opaque `feylore_session` cookie backed by PostgreSQL.

**Architectural boundary:** The IdP proves identity. Feylore owns the user record, session, roles, permissions, and all application authorization. OIDC groups or roles are never mapped into Feylore permissions.

## Session model

- Opaque random session token (hashed server-side only)
- `httpOnly` cookie, `SameSite=Lax`, `Secure` in production
- 30-day session lifetime
- Permission-based authorization (see [AUTHORIZATION.md](./AUTHORIZATION.md))

## Environment configuration

| Variable | Default | Purpose |
|----------|---------|---------|
| `AUTH_INTERNAL_ENABLED` | `true` | Normal email/password login for all users |
| `AUTH_OIDC_ENABLED` | `false` | OIDC login |
| `AUTH_INTERNAL_RECOVERY_ENABLED` | `true` | Break-glass password login for existing password users when internal auth is disabled |
| `OIDC_ISSUER_URL` | — | Required when OIDC enabled; normalized at startup |
| `OIDC_CLIENT_ID` | — | Required when OIDC enabled |
| `OIDC_CLIENT_SECRET` | — | Optional; omit for public clients using PKCE |
| `OIDC_SCOPES` | `openid,profile,email` | Comma-separated scopes |
| `OIDC_AUTO_PROVISION` | `false` | Create a Feylore user on first OIDC login when no identity match exists |
| `OIDC_ALLOW_PRIVATE_ISSUER` | `false` | Allow discovery/token/userinfo to the configured issuer origin on private networks |
| `OIDC_LABEL` | — | Optional label for the login button |
| `SMTP_HOST` | — | SMTP server host (optional; enables password reset when set with `SMTP_FROM`) |
| `SMTP_PORT` | `587` | SMTP port |
| `SMTP_USER` | — | SMTP auth username (optional) |
| `SMTP_PASS` | — | SMTP auth password (optional) |
| `SMTP_FROM` | — | From address for outbound mail (required with `SMTP_HOST` for reset) |

Callback URL (derived): `{APP_URL}/api/v1/auth/oidc/callback`

At least one of `AUTH_INTERNAL_ENABLED` or `AUTH_OIDC_ENABLED` must be `true`.

## Recovery semantics (security policy)

`AUTH_INTERNAL_RECOVERY_ENABLED=true` does **not** make `AUTH_INTERNAL_ENABLED=false` equivalent to “OIDC only” in practice. The effective policy is:

> **OIDC for normal login, with password login still available to anyone who already has a password.**

This is a deliberate break-glass mechanism. The login UI exposes recovery as a **separate** path (`recovery: true` from `/auth/methods`), not the default password form.

Operators who want true OIDC-only login must set `AUTH_INTERNAL_RECOVERY_ENABLED=false` and accept that a misconfigured IdP can lock out password-capable users (except first-run setup when no users exist).

## Password reset (SMTP)

When `SMTP_HOST` and `SMTP_FROM` are configured, Feylore exposes email-based password reset:

1. User requests reset via `POST /api/v1/auth/password-reset/request` with their email.
2. The API always returns success (no email enumeration).
3. Eligible users receive a single-use link valid for 1 hour.
4. User sets a new password via `POST /api/v1/auth/password-reset/confirm`.
5. All existing sessions are revoked on successful reset.

Eligibility is governed by `AuthPolicyService`:

- Users with an existing password may reset it when SMTP is available.
- OIDC-only users may **establish** a local password via reset only when `canSetPassword()` is true (same rule as `POST /auth/password`).

`PasswordResetService` orchestrates tokens and mail only; it does not encode independent policy rules.

## Session and device linkage

Login accepts an optional `deviceId`. The server verifies `devices.id` belongs to the authenticated user before writing `sessions.deviceId`. A client-supplied UUID is never trusted on its own. If verification fails, the session is created without device linkage.

Users can list and revoke active sessions via `/api/v1/auth/sessions`. Revoking a device deletes all sessions linked to that device.

## OIDC flow

1. Browser requests `GET /api/v1/auth/oidc/login`
2. Feylore stores OAuth state (PKCE verifier, nonce) server-side and redirects to the IdP
3. IdP authenticates the user and redirects to `/api/v1/auth/oidc/callback`
4. Feylore validates state/nonce, exchanges the code, validates the ID token
5. Feylore resolves or creates the linked user and issues a normal application session cookie

All outbound OIDC HTTP traffic is restricted to the **configured issuer origin**. Redirects during discovery, token exchange, or userinfo cannot escape that origin.

## Account linking

| Scenario | Behavior |
|----------|----------|
| OIDC login, identity exists | Log into the linked Feylore user |
| OIDC login, no identity, auto-provision on | Create user + identity (`member` role) |
| OIDC login, no identity, auto-provision off | Reject; no account created |
| Authenticated user links OIDC | Attach identity to current user |
| Identity already linked to another user | `409 Conflict`; never transferable |
| Unlink | Allowed only if another login method remains |

Linking is **explicit** — identities are never auto-linked by email alone.

Auto-provisioned usernames are derived from `preferred_username`, then email local-part, then a collision-safe suffix. The authoritative identity key is OIDC `(issuer, sub)`.

## API endpoints

| Method | Path | Description |
|--------|------|-------------|
| GET | `/api/v1/auth/methods` | Public auth method flags |
| GET | `/api/v1/admin/system/auth` | Read-only auth/OIDC/SMTP diagnostics (`system.settings.read`) |
| GET | `/api/v1/auth/oidc/login` | Start OIDC login (redirect; validates same-origin relative `return_to`) |
| GET | `/api/v1/auth/oidc/callback` | OIDC callback (redirect; verifies active session & preserves session on link) |
| POST | `/api/v1/auth/oidc/link` | Start link flow (returns `{ url }`) |
| DELETE | `/api/v1/auth/oidc/link` | Unlink identity |
| GET | `/api/v1/auth/identities` | List linked identities for current user |
| GET | `/api/v1/auth/sessions` | List active sessions for current user |
| DELETE | `/api/v1/auth/sessions/:id` | Revoke a session |
| DELETE | `/api/v1/auth/sessions?others=true` | Revoke all sessions except current |
| POST | `/api/v1/auth/password` | Change or establish local password (rate-limited; revokes other sessions) |
| POST | `/api/v1/auth/password-reset/request` | Request password reset email |
| POST | `/api/v1/auth/password-reset/confirm` | Set new password from reset token (rejects disabled accounts; revokes all sessions) |

### `/auth/methods` response

```json
{
  "internal": true,
  "oidc": false,
  "recovery": false,
  "passwordReset": false,
  "oidcLabel": "Your identity provider"
}
```

## Future multi-provider support

V1 uses a single env-configured provider (`provider_key = "default"`). The `user_oidc_identities` table is keyed by `(provider_key, issuer, subject)` so additional providers can be added later without a schema break. Supporting multiple concurrent IdPs requires:

1. **Hybrid Env + DB Provider Registry (`oidc_providers`)**: Environment-defined providers are authoritative and read-only in the UI. Database-defined providers support AES-256-GCM encrypted client secrets (`CONFIG_ENCRYPTION_SECRET`), secret rotation, and administrative management.
2. **Identity Separation**: Distinguish provider configuration identity (`provider_key`) from the authoritative OIDC `(issuer, subject)` identity pair. Enforce uniqueness and prevent duplicate or ambiguous identity associations across providers and accounts.
3. **Scoped Callback & Login Routes**: Parameterize `/api/v1/auth/oidc/:providerKey/login` and `/api/v1/auth/oidc/:providerKey/callback` (retaining `/api/v1/auth/oidc/login` & `/callback` as aliases for `"default"`), storing and validating `providerKey` in `oidc_auth_states`.
4. **Per-Provider Discovery & Diagnostics**: Maintain a per-`providerKey` discovery cache and surface per-provider diagnostics (source: `env` vs `database`, read-only flag) in `GET /api/v1/admin/system/auth`.
5. **Login UI & Account Linking**: Render one sign-in action per enabled provider on `/login` and per-provider link/unlink rows in Security & Sign-in settings (`/settings/security`).

---

## Identity Model, Claim Ownership & OIDC Maturity

### 1. Stable Internal Account Identity

Feylore's internal user identity is `users.id` (UUIDv7). All library memberships, reading/playback progress, ratings, shelves, profiles, sessions, devices, and RBAC assignments bind strictly to `users.id` — never to an email address, username, or external OIDC `sub`.

- **Authoritative External Key**: `(provider_key, issuer, subject)` in `user_oidc_identities`. Email is a lookup/notification attribute and display hint, **never** an automatic identity-join key (preventing account-takeover via unverified or recycled IdP emails).
- **Username Allocation**: Derived from `preferred_username`, then email local-part, then `user-<hash>`, filtered against `RESERVED_USERNAMES` (`isReservedUsername`) and deduplicated cleanly.

### 2. Claim Ownership & Synchronization Policy

When an OIDC user logs in or links an account, claims are mapped as follows:

| Attribute | Initial Provisioning (`autoProvision`) | Subsequent Logins | User Editable in Feylore? | Notes |
|---|---|---|---|---|
| `sub` + `issuer` | Stored as immutable `(provider_key, issuer, subject)` | Verified against `user_oidc_identities` | No | Never auto-reassigned on email match |
| `email` | Normalized lowercase; stored on `users.email` & identity | Updated on `user_oidc_identities.email` only | Yes (local) | Does not silently overwrite `users.email` if user changed it locally |
| `name` | Seeded into `users.display_name` | Updated on `user_oidc_identities.display_name` only | Yes | Respects user-edited `displayName` |
| `preferred_username` | Used for initial collision-safe `users.username` | Ignored after creation | Yes (via username flow) | Preserves profile URLs `/users/:username` |
| `locale` | Falls back to instance `defaultLocale` | Ignored | Yes (`/settings/language`) | — |
| `picture` | Not auto-fetched in V1 (avoids untrusted SSRF avatar fetches) | Not auto-fetched | Yes (`AvatarCropDialog`) | Future opt-in avatar import must use `outboundFetch` + `validateImageUpload` |

### 3. Group-to-Role Mapping Evaluation

**Current Policy**: Feylore owns roles and permissions (`roles`, `permissions`, `user_roles`). OIDC claims do **not** map into Feylore permissions.

**Approved Design (Opt-in Administrative Feature)**:
- Opt-in per provider with **explicit allowlists** (`{ groupClaim: "groups", mappings: [{ externalGroup, roleId }], syncMode: "additive" | "authoritative" }`).
- **Safety & Provenance Invariants**:
  - Preserve explicit provenance of locally assigned roles vs. externally synced roles (e.g. `source: "local" | "oidc"`, `providerKey`) so external role revocation never strips locally granted roles, and revoking an external group removes only the externally granted assignment.
  - Never create roles dynamically from IdP claims.
  - Protect the final effective administrator (`ADMIN_AREA_PERMISSIONS` / `SYSTEM_SETTINGS_WRITE`) from being demoted or locked out by external sync.
  - Record all mapping configuration changes and role-sync mutations in `audit_logs`.

### 4. OIDC-Only Accounts & Local Recovery

- OIDC-provisioned accounts have `password_hash = null` (`hasPassword: false`).
- **Unlink guard**: `OidcService.unlinkIdentity` blocks unlinking the last OIDC identity when `passwordHash` is null (`ValidationError`), preventing self-lockout.
- **Establishing a local password**: Allowed via `POST /api/v1/auth/password` when `AuthPolicyService.canSetPassword()` (`AUTH_INTERNAL_ENABLED=true`) is true, or via SMTP password-reset link when `canPasswordResetEstablishPassword()` is true.
- **Sessions & Logout**:
  - `POST /api/v1/auth/logout` deletes the DB session, clears `feylore_session`, and returns `logoutRedirectUrl` built from the IdP's `end_session_endpoint` when `AUTH_OIDC_ENABLED=true`.
  - **Gap to close**: Store the OIDC `id_token` (encrypted) per OIDC-originated session for IdPs requiring `id_token_hint` on `end_session_endpoint`, and evaluate OIDC Back-Channel Logout (`POST /api/v1/auth/oidc/backchannel-logout`) for IdP-initiated session revocation.

### 5. Live External IdP & SMTP Acceptance Requirements

Before marking live external IdP/SMTP support complete, verify against real instances:

- **Target IdPs**: Authentik, Keycloak, Authelia, Pocket ID, Microsoft Entra ID, Google Workspace.
- **Compatibility Matrix**:
  - Issuer URL trailing-slash normalization (e.g. Keycloak `/realms/<realm>` vs Authentik `/application/o/<slug>/` vs Entra `/v2.0`).
  - Public client PKCE (`None()`) vs confidential client (`ClientSecretPost` / `ClientSecretBasic` — some IdPs require `ClientSecretBasic`).
  - Claims present in `id_token` vs `userinfo_endpoint` fallback.
  - `end_session_endpoint` behavior with and without `id_token_hint` and `post_logout_redirect_uri`.
- **Security Hardening Verified**:
  - `issuerBoundFetch` blocks private/loopback/CGNAT/IPv4-mapped IPv6/multicast targets unless `OIDC_ALLOW_PRIVATE_ISSUER=true`, pins DNS resolution, caps redirects (3), and enforces same-origin on discovery/token/userinfo.
  - `sanitizeReturnTo` rejects protocol-relative (`//`), backslash (`\`), and cross-origin `return_to` redirects.
  - OIDC link callbacks verify `request.user?.id` matches `oidc_auth_states.user_id` and preserve the active session (`preserveSessionOnLink: true`).
  - Live SMTP password reset acceptance: verify `requestReset`, single-use 1-hour expiry, token superseding/pruning, disabled-user rejection, and full session revocation on confirm against a real SMTP relay.

### 6. Wave 6 Security & Migration Design Review (Independent V1 Track)

Before implementing database-managed multi-provider OIDC (`oidc_providers`), the following security and migration contracts are mandatory:

- **Precedence:** Environment-defined providers (such as `default`) are authoritative and read-only in the admin UI; DB-defined providers cannot collide with or override an active env `provider_key`.
- **Secret encryption & rotation:** DB-stored client secrets are encrypted at rest with AES-256-GCM using the server master key (`FEYLORE_ENCRYPTION_KEY`) and versioned key IDs so key rotation re-wraps secrets without plaintext exposure in logs or API responses.
- **Provider disable / delete semantics:** Disabling a provider blocks new logins and linking while preserving existing `user_oidc_identities` links for re-enablement; deleting a provider requires explicit confirmation, prevents orphaning passwordless-only accounts without recovery notice, and revokes pending `oidc_auth_states`.
- **Group removal & role provenance:** Role assignments synced from OIDC carry `source = "oidc"` and `provider_key`. Removing a user from an IdP group revokes only externally assigned roles from that provider, never locally granted roles, and never demotes the final effective administrator.
- **Mocked vs. Live Acceptance:** Unit and integration tests with mocked IdP endpoints validate protocol/SSRF/linking logic; release sign-off tracks live verified status separately per IdP (**Authentik**, **Authelia**, **Keycloak**, **Pocket ID**) and live SMTP relay.
