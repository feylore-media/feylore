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
];

export function PersonalSyncAccountsSection() {
  const [connections, setConnections] = useState<ConnectedAccountPublic[]>([]);
  const [enabledProviders, setEnabledProviders] = useState<
    PersonalIntegrationProviderKey[]
  >([]);
  const [tokens, setTokens] = useState<Record<string, string>>({});
  const [usernames, setUsernames] = useState<Record<string, string>>({});
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await api<{
        data: {
          connections: ConnectedAccountPublic[];
          enabledProviders: PersonalIntegrationProviderKey[];
        };
      }>("/account/connected-accounts");
      setConnections(res.data.connections ?? []);
      setEnabledProviders(res.data.enabledProviders ?? []);
    } catch {
      // Non-blocking
    }
  }, []);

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
                  label="Personal Access Token"
                  htmlFor={`conn-token-${meta.key}`}
                  description="Paste your personal OAuth access token from your account settings on this service."
                >
                  <Input
                    id={`conn-token-${meta.key}`}
                    type="password"
                    autoComplete="off"
                    disabled={busy}
                    placeholder={
                      conn
                        ? "Enter a new token to replace"
                        : "Personal access token"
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
                          {dir === "disabled" ? "Disabled" : "Import only"}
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
    </>
  );
}
