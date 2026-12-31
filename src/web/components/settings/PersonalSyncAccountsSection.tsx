import { useCallback, useEffect, useState } from "react";
import type {
  ConnectedAccountPublic,
  PersonalIntegrationProviderKey,
  SyncCategory,
  SyncDirection,
} from "@shared/connected-accounts";
import { api, formatApiError } from "../../app/api";
import { Button, Input, Select } from "../primitives";
import { Badge, FormField, FormSection, Notice, StatusIndicator } from "../ui";
import styles from "../../app/pages/pages.module.css";

interface ImplementedSyncProvider {
  key: PersonalIntegrationProviderKey;
  mark: string;
  label: string;
  description: string;
  credentialLabel: string;
  credentialHelp: string;
  credentialPlaceholder: string;
  capabilities: string[];
  categories: Array<{
    key: SyncCategory;
    label: string;
    directions: SyncDirection[];
  }>;
}

/**
 * Only advertise providers and synchronization directions that are actually
 * implemented and verified.
 */
const IMPLEMENTED_SYNC_PROVIDERS: ImplementedSyncProvider[] = [
  {
    key: "trakt",
    mark: "T",
    label: "Trakt",
    description:
      "Import your personal movie & TV watch history, ratings, and watchlist from Trakt. Credentials belong exclusively to your account and are separate from instance metadata providers.",
    credentialLabel: "Personal OAuth Access Token",
    credentialHelp:
      "Paste your personal Trakt OAuth access token from your authorized Trakt account.",
    credentialPlaceholder: "Trakt access token",
    capabilities: [
      "Watch history (import)",
      "Ratings (import)",
      "Watchlist (import)",
    ],
    categories: [
      {
        key: "history",
        label: "Watch History",
        directions: ["disabled", "import_only"],
      },
      {
        key: "ratings",
        label: "Ratings",
        directions: ["disabled", "import_only"],
      },
      {
        key: "watchlist",
        label: "Watchlist",
        directions: ["disabled", "import_only"],
      },
    ],
  },
  {
    key: "listenbrainz",
    mark: "LB",
    label: "ListenBrainz",
    description:
      "Scrobble qualifying music plays and now-playing updates to your personal ListenBrainz account. Completely separate from instance MusicBrainz metadata lookups.",
    credentialLabel: "ListenBrainz User Token",
    credentialHelp:
      "Copy your personal User Token from listenbrainz.org/settings. Stored encrypted and never exposed to other users.",
    credentialPlaceholder: "ListenBrainz user token",
    capabilities: ["Scrobbling (export)", "Now playing (export)"],
    categories: [
      {
        key: "scrobble",
        label: "Qualifying Scrobbles",
        directions: ["disabled", "export_only"],
      },
      {
        key: "now_playing",
        label: "Now Playing Announcements",
        directions: ["disabled", "export_only"],
      },
    ],
  },
  {
    key: "lastfm",
    mark: "LF",
    label: "Last.fm",
    description:
      "Scrobble qualifying music plays and now-playing updates to your personal Last.fm account using Last.fm application authorization and your personal session key (sk).",
    credentialLabel: "Last.fm Personal Session Key (sk)",
    credentialHelp:
      "Last.fm uses application API Key/Secret (configured at the instance level) plus a per-user Session Key (sk) obtained after authorizing the application — not a generic OAuth personal access token.",
    credentialPlaceholder: "Last.fm session key (sk)",
    capabilities: ["Scrobbling (export)", "Now playing (export)"],
    categories: [
      {
        key: "scrobble",
        label: "Qualifying Scrobbles",
        directions: ["disabled", "export_only"],
      },
      {
        key: "now_playing",
        label: "Now Playing Announcements",
        directions: ["disabled", "export_only"],
      },
    ],
  },
];

interface ClientAppCredentialItem {
  id: string;
  clientType: string;
  label: string;
  username: string;
  lastUsedAt: string | null;
  revokedAt: string | null;
  createdAt: string;
}

import { useTranslation } from "react-i18next";
import { usePermission } from "../../app/auth-context";
import { PERMISSIONS } from "@shared/permissions";
export function PersonalSyncAccountsSection() {
  const canOpds = usePermission(PERMISSIONS.COMICS_READ);
  const { t } = useTranslation("comics");
  const [connections, setConnections] = useState<ConnectedAccountPublic[]>([]);
  const [enabledProviders, setEnabledProviders] = useState<
    PersonalIntegrationProviderKey[]
  >([]);
  const [tokens, setTokens] = useState<Record<string, string>>({});
  const [usernames, setUsernames] = useState<Record<string, string>>({});
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  const [appCreds, setAppCreds] = useState<ClientAppCredentialItem[]>([]);
  const [newCredLabel, setNewCredLabel] = useState("");
  const [newCredType, setNewCredType] = useState<
    "opensubsonic" | "gpodder" | "iptv" | "opds"
  >("opensubsonic");
  const [createdSecret, setCreatedSecret] = useState<{
    label: string;
    clientType: string;
    username: string;
    appPassword: string;
  } | null>(null);

  const load = useCallback(async () => {
    try {
      const [res, credRes] = await Promise.all([
        api<{
          data: {
            connections: ConnectedAccountPublic[];
            enabledProviders: PersonalIntegrationProviderKey[];
          };
        }>("/account/connected-accounts"),
        api<{ data: ClientAppCredentialItem[] }>(
          "/account/client-credentials",
        ).catch(() => ({ data: [] })),
      ]);
      setConnections(res.data.connections ?? []);
      setEnabledProviders(res.data.enabledProviders ?? []);
      setAppCreds((credRes.data ?? []).filter((c) => !c.revokedAt));
    } catch {
      // Non-blocking
    }
  }, []);

  const createClientCred = async (
    clientType: "opensubsonic" | "gpodder" | "iptv" | "opds",
  ) => {
    const label = newCredLabel.trim();
    if (!label) return;
    setBusyKey("client-creds");
    try {
      const res = await api<{
        data: ClientAppCredentialItem & { appPassword: string };
      }>("/account/client-credentials", {
        method: "POST",
        body: JSON.stringify({ label, clientType }),
      });
      setCreatedSecret({
        label: res.data.label,
        clientType: res.data.clientType,
        username: res.data.username,
        appPassword: res.data.appPassword,
      });
      setNewCredLabel("");
      await load();
    } finally {
      setBusyKey(null);
    }
  };

  const revokeClientCred = async (id: string) => {
    setBusyKey("client-creds");
    try {
      await api(`/account/client-credentials/${id}`, { method: "DELETE" });
      setCreatedSecret(null);
      await load();
    } finally {
      setBusyKey(null);
    }
  };

  useEffect(() => {
    void load();
  }, [load]);

  const connect = async (providerKey: PersonalIntegrationProviderKey) => {
    const accessToken = (tokens[providerKey] ?? "").trim();
    if (!accessToken) return;
    setBusyKey(providerKey);
    setMessage(null);
    try {
      await api("/account/connected-accounts", {
        method: "POST",
        body: JSON.stringify({
          providerKey,
          accessToken,
          externalUsername: (usernames[providerKey] ?? "").trim() || undefined,
        }),
      });
      setTokens((prev) => ({ ...prev, [providerKey]: "" }));
      await load();
      setMessage(
        `${providerKey} connected. All sync categories start disabled until you explicitly enable them.`,
      );
    } catch (err) {
      setMessage(formatApiError(err, "Failed to connect account"));
    } finally {
      setBusyKey(null);
    }
  };

  const updatePref = async (
    providerKey: PersonalIntegrationProviderKey,
    category: SyncCategory,
    direction: SyncDirection,
  ) => {
    setBusyKey(providerKey);
    try {
      await api(`/account/connected-accounts/${providerKey}`, {
        method: "PATCH",
        body: JSON.stringify({
          syncPreferences: { [category]: direction },
        }),
      });
      await load();
    } finally {
      setBusyKey(null);
    }
  };

  const disconnect = async (providerKey: PersonalIntegrationProviderKey) => {
    setBusyKey(providerKey);
    setMessage(null);
    try {
      await api(`/account/connected-accounts/${providerKey}`, {
        method: "DELETE",
      });
      await load();
      setMessage(`${providerKey} disconnected.`);
    } finally {
      setBusyKey(null);
    }
  };

  const syncTrakt = async () => {
    setBusyKey("trakt");
    setMessage(null);
    try {
      const res = await api<{
        data: {
          importedWatches: number;
          importedRatings: number;
          importedWatchlist: number;
        };
      }>("/account/connected-accounts/trakt/sync", { method: "POST" });
      await load();
      setMessage(
        `Trakt sync complete: ${res.data.importedWatches} watches, ${res.data.importedRatings} ratings, ${res.data.importedWatchlist} watchlist items.`,
      );
    } catch (err) {
      setMessage(formatApiError(err, "Trakt sync failed"));
    } finally {
      setBusyKey(null);
    }
  };

  return (
    <>
      {message && (
        <p
          role="status"
          style={{ fontSize: "0.875rem", color: "var(--color-text-muted)" }}
        >
          {message}
        </p>
      )}
      {IMPLEMENTED_SYNC_PROVIDERS.map((meta) => {
        const conn = connections.find((c) => c.providerKey === meta.key);
        const instanceEnabled = enabledProviders.includes(meta.key);
        const busy = busyKey === meta.key;

        return (
          <FormSection
            key={meta.key}
            title={meta.label}
            description={meta.description}
          >
            <div
              style={{
                display: "flex",
                flexWrap: "wrap",
                alignItems: "center",
                justifyContent: "space-between",
                gap: "var(--space-3)",
              }}
            >
              <div className={styles.settingsCompactRow}>
                <span
                  aria-hidden="true"
                  style={{
                    display: "inline-flex",
                    alignItems: "center",
                    justifyContent: "center",
                    width: "2rem",
                    height: "2rem",
                    borderRadius: "var(--radius-sm)",
                    background: "var(--color-accent-subtle)",
                    color: "var(--color-accent)",
                    fontWeight: 700,
                    fontSize: "0.875rem",
                  }}
                >
                  {meta.mark}
                </span>
                <div style={{ display: "grid", gap: "2px" }}>
                  <span
                    style={{
                      fontSize: "var(--text-xs, 0.75rem)",
                      color: "var(--color-text-muted)",
                    }}
                  >
                    Supported capabilities
                  </span>
                  <div className={styles.settingsCompactRow}>
                    {meta.capabilities.map((cap) => (
                      <Badge key={cap} role="info">
                        {cap}
                      </Badge>
                    ))}
                  </div>
                </div>
              </div>

              <StatusIndicator
                role={
                  !instanceEnabled
                    ? "warning"
                    : conn?.status === "active"
                      ? "success"
                      : "neutral"
                }
                variant="dot"
                label={
                  !instanceEnabled
                    ? "Disabled by administrator"
                    : conn?.status === "active"
                      ? `Connected${conn.externalUsername ? ` as ${conn.externalUsername}` : ""}`
                      : "Disconnected"
                }
              />
            </div>

            {!instanceEnabled && (
              <Notice
                tone="warning"
                title="Integration paused by instance administrator"
              >
                Synchronization with this provider is currently disabled on this
                instance. Your stored connection is preserved and you may
                disconnect it at any time.
              </Notice>
            )}

            {instanceEnabled && (
              <div style={{ display: "grid", gap: "var(--space-3)" }}>
                <FormField
                  label={meta.credentialLabel}
                  htmlFor={`conn-token-${meta.key}`}
                  description={meta.credentialHelp}
                >
                  <Input
                    id={`conn-token-${meta.key}`}
                    type="password"
                    autoComplete="off"
                    disabled={busy}
                    placeholder={
                      conn
                        ? `Enter a new ${meta.credentialLabel.toLowerCase()} to replace`
                        : meta.credentialPlaceholder
                    }
                    value={tokens[meta.key] ?? ""}
                    onChange={(e) =>
                      setTokens((prev) => ({
                        ...prev,
                        [meta.key]: e.target.value,
                      }))
                    }
                  />
                </FormField>

                <FormField
                  label="External Username (optional)"
                  htmlFor={`conn-user-${meta.key}`}
                >
                  <Input
                    id={`conn-user-${meta.key}`}
                    type="text"
                    disabled={busy}
                    placeholder="Username"
                    value={usernames[meta.key] ?? conn?.externalUsername ?? ""}
                    onChange={(e) =>
                      setUsernames((prev) => ({
                        ...prev,
                        [meta.key]: e.target.value,
                      }))
                    }
                  />
                </FormField>

                <div className={styles.settingsActionsRow}>
                  <Button
                    type="button"
                    variant="primary"
                    disabled={busy || !(tokens[meta.key] ?? "").trim()}
                    onClick={() => void connect(meta.key)}
                  >
                    {conn ? "Update token" : "Connect"}
                  </Button>
                  {conn && meta.key === "trakt" && (
                    <Button
                      type="button"
                      disabled={busy}
                      onClick={() => void syncTrakt()}
                    >
                      Sync Now
                    </Button>
                  )}
                  {conn && (
                    <Button
                      type="button"
                      disabled={busy}
                      onClick={() => void disconnect(meta.key)}
                    >
                      Disconnect
                    </Button>
                  )}
                </div>
              </div>
            )}

            {conn && (
              <div
                style={{
                  display: "grid",
                  gridTemplateColumns: "repeat(auto-fit, minmax(12rem, 1fr))",
                  gap: "var(--space-3)",
                  marginTop: "var(--space-2)",
                }}
              >
                {meta.categories.map((cat) => (
                  <FormField
                    key={cat.key}
                    label={cat.label}
                    htmlFor={`sync-${meta.key}-${cat.key}`}
                  >
                    <Select
                      id={`sync-${meta.key}-${cat.key}`}
                      disabled={busy || !instanceEnabled}
                      value={conn.syncPreferences[cat.key]}
                      onChange={(e) =>
                        void updatePref(
                          meta.key,
                          cat.key,
                          e.target.value as SyncDirection,
                        )
                      }
                    >
                      {cat.directions.map((dir) => (
                        <option key={dir} value={dir}>
                          {dir === "disabled"
                            ? "Disabled"
                            : dir === "export_only"
                              ? "Export only"
                              : "Import only"}
                        </option>
                      ))}
                    </Select>
                  </FormField>
                ))}
              </div>
            )}
          </FormSection>
        );
      })}

      <FormSection
        title="External Client App Passwords"
        description="Generate revocable, protocol-scoped app passwords for music players (OpenSubsonic at /rest), podcast apps (gPodder API v2 at /api/2), OPDS readers, and IPTV / EPG clients (M3U8 at /api/iptv/channels.m3u & XMLTV at /api/iptv/xmltv.xml). Primary account passwords are never accepted."
      >
        <div
          style={{
            display: "flex",
            flexWrap: "wrap",
            gap: "var(--space-2)",
            alignItems: "end",
          }}
        >
          <FormField label="Protocol" htmlFor="client-cred-type">
            <Select
              id="client-cred-type"
              value={newCredType}
              onChange={(e) =>
                setNewCredType(
                  e.target.value as
                    "opensubsonic" | "gpodder" | "iptv" | "opds",
                )
              }
            >
              {canOpds && <option value="opds">OPDS (Comics)</option>}
              <option value="opensubsonic">OpenSubsonic (Music · /rest)</option>
              <option value="gpodder">gPodder v2 (Podcasts · /api/2)</option>
              <option value="iptv">IPTV M3U & XMLTV (/api/iptv)</option>
            </Select>
          </FormField>
          <FormField label="Client Label" htmlFor="opensubsonic-cred-label">
            <Input
              id="opensubsonic-cred-label"
              placeholder={
                newCredType === "opds"
                  ? t("opdsLabel")
                  : newCredType === "gpodder"
                    ? "e.g. AntennaPod on Pixel"
                    : newCredType === "iptv"
                      ? "e.g. Kodi / TiviMate Living Room"
                      : "e.g. Symfonium on Phone"
              }
              value={newCredLabel}
              onChange={(e) => setNewCredLabel(e.target.value)}
            />
          </FormField>
          <Button
            type="button"
            variant="primary"
            disabled={busyKey === "client-creds" || !newCredLabel.trim()}
            onClick={() => void createClientCred(newCredType)}
          >
            Generate App Password
          </Button>
        </div>

        {canOpds && (
          <details open={newCredType === "opds"}>
            <summary>{t("opdsConnect")}</summary>
            <p>{t("opdsHelp")}</p>
            {["v1", "v2"].map((version) => (
              <p key={version}>
                OPDS {version === "v1" ? "1.2" : "2.0"}{" "}
                <code style={{ overflowWrap: "anywhere" }}>
                  {window.location.origin + "/api/opds/" + version}
                </code>
              </p>
            ))}
            <p>{t("opdsLimit")}</p>
          </details>
        )}
        {createdSecret && (
          <Notice
            tone="warning"
            title={`${
              createdSecret.clientType === "opds"
                ? "OPDS"
                : createdSecret.clientType === "gpodder"
                  ? "gPodder"
                  : createdSecret.clientType === "iptv"
                    ? "IPTV M3U/XMLTV"
                    : "OpenSubsonic"
            } app password created for ${createdSecret.label} (shown once)`}
          >
            Username: <code>{createdSecret.username}</code> · App Password:{" "}
            <code>{createdSecret.appPassword}</code>
            {createdSecret.clientType === "iptv" && (
              <div
                style={{ marginTop: "var(--space-1)", fontSize: "0.8125rem" }}
              >
                Playlist:{" "}
                <code>{`/api/iptv/channels.m3u?u=${encodeURIComponent(createdSecret.username)}&p=${encodeURIComponent(createdSecret.appPassword)}`}</code>
              </div>
            )}
          </Notice>
        )}

        {appCreds.length > 0 && (
          <div style={{ display: "grid", gap: "var(--space-2)" }}>
            {appCreds.map((cred) => (
              <div
                key={cred.id}
                style={{
                  display: "flex",
                  flexWrap: "wrap",
                  justifyContent: "space-between",
                  alignItems: "center",
                  gap: "var(--space-2)",
                  padding: "var(--space-2) var(--space-3)",
                  borderRadius: "var(--radius-sm)",
                  border: "1px solid var(--color-border)",
                }}
              >
                <div>
                  <Badge role="info">
                    {cred.clientType === "opds"
                      ? "OPDS"
                      : cred.clientType === "gpodder"
                        ? "gPodder"
                        : cred.clientType === "iptv"
                          ? "IPTV"
                          : "OpenSubsonic"}
                  </Badge>{" "}
                  <strong>{cred.label}</strong>{" "}
                  <span
                    style={{
                      fontSize: "0.8125rem",
                      color: "var(--color-text-muted)",
                    }}
                  >
                    ({cred.username})
                    {cred.lastUsedAt
                      ? ` · Last used ${cred.lastUsedAt.slice(0, 10)}`
                      : " · Never used"}
                  </span>
                </div>
                <Button
                  type="button"
                  size="sm"
                  disabled={busyKey === "client-creds"}
                  onClick={() => void revokeClientCred(cred.id)}
                >
                  Revoke
                </Button>
              </div>
            ))}
          </div>
        )}
      </FormSection>
    </>
  );
}
