import { useEffect, useState } from "react";
import { Link } from "react-router";
import { useTranslation } from "react-i18next";
import { api, formatApiError } from "../api";
import type { ExternalProviderInfo } from "@shared/ratings";
import { Button, Input } from "../../components/primitives";
import {
  Badge,
  ConfirmDialog,
  FormField,
  FormSection,
  Notice,
  StatusIndicator,
} from "../../components/ui";
import { LoadingState } from "../../components/states";
import styles from "./pages.module.css";
import {
  SettingsFeedbackBanner,
  SettingsPageHeader,
  SettingsPageShell,
} from "../../components/settings/SettingsScaffold";
import { PersonalSyncAccountsSection } from "../../components/settings/PersonalSyncAccountsSection";

const PROVIDER_BRAND_MARKS: Record<string, string> = {
  hardcover: "H",
};

export function SettingsConnectionsPage() {
  const { t } = useTranslation(["settings", "admin"]);
  const [data, setData] = useState<ExternalProviderInfo[]>();
  const [tokensByProvider, setTokensByProvider] = useState<
    Record<string, string>
  >({});
  const [feedback, setFeedback] = useState<{
    text: string;
    isError: boolean;
  } | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirmRevokeKey, setConfirmRevokeKey] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    void api<{ data: ExternalProviderInfo[] }>("/account/connections")
      .then((r) => {
        if (active) setData(r.data);
      })
      .catch((err) => {
        if (active) {
          setFeedback({
            text: formatApiError(err, t("admin:tasks.error")),
            isError: true,
          });
        }
      });
    return () => {
      active = false;
    };
  }, [t]);

  async function update(key: string, revoke: boolean) {
    const providerToken = tokensByProvider[key] ?? "";
    setBusy(true);
    setFeedback(null);
    try {
      await api(`/reviews/external/credentials${revoke ? `/${key}` : ""}`, {
        method: revoke ? "DELETE" : "POST",
        ...(revoke
          ? {}
          : {
              body: JSON.stringify({ providerKey: key, token: providerToken }),
            }),
      });
      setTokensByProvider((prev) => ({ ...prev, [key]: "" }));
      const r = await api<{ data: ExternalProviderInfo[] }>(
        "/account/connections",
      );
      setData(r.data);
      setFeedback({ text: t("admin:tasks.saved"), isError: false });
    } catch (err) {
      setFeedback({
        text: formatApiError(err, t("admin:tasks.error")),
        isError: true,
      });
    } finally {
      setBusy(false);
    }
  }

  return (
    <SettingsPageShell>
      <SettingsPageHeader
        title={t("admin:waveC.personalConnections")}
        description={t("personalConnectionsDescription", {
          defaultValue:
            "Authorize your own personal accounts on external services. Credentials are encrypted on the server, never returned after saving, and used only when you explicitly publish or sync.",
        })}
      />
      <p className={styles.lead}>
        {t("connectionsSecurityCrossLink", {
          defaultValue:
            "Linked sign-in providers (such as OIDC) are managed under ",
        })}
        <Link to="/settings/security">
          {t("security", { defaultValue: "Security & Sign-in" })}
        </Link>
        .
      </p>
      {feedback && (
        <SettingsFeedbackBanner
          message={feedback.text}
          isError={feedback.isError}
        />
      )}
      {!data ? (
        <LoadingState />
      ) : (
        data.map((p) => {
          const token = tokensByProvider[p.key] ?? "";
          const mark =
            PROVIDER_BRAND_MARKS[p.key] ?? p.label.slice(0, 1).toUpperCase();
          return (
            <FormSection
              key={p.key}
              title={p.label}
              description={p.description}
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
                    {mark}
                  </span>
                  <div style={{ display: "grid", gap: "2px" }}>
                    <span
                      style={{
                        fontSize: "var(--text-xs, 0.75rem)",
                        color: "var(--color-text-muted)",
                      }}
                    >
                      {t("supportedCapabilities", {
                        defaultValue: "Supported capabilities",
                      })}
                    </span>
                    <div className={styles.settingsCompactRow}>
                      <Badge role="info">
                        {t("connectionCapabilityPosting", {
                          defaultValue: "Review posting",
                        })}
                      </Badge>
                    </div>
                  </div>
                </div>
                <StatusIndicator
                  role={p.userAuthorized ? "success" : "neutral"}
                  variant="dot"
                  label={
                    p.userAuthorized
                      ? t("connected", { defaultValue: "Connected" })
                      : t("disconnected", { defaultValue: "Disconnected" })
                  }
                />
              </div>

              {!p.enabled && (
                <Notice
                  tone="warning"
                  title={t("connectionPausedByAdmin", {
                    defaultValue: "Posting paused by instance administrator",
                  })}
                >
                  {t("connectionPausedByAdminBody", {
                    defaultValue:
                      "Outbound posting to this provider is currently disabled on this instance. You can still remove your stored credential at any time.",
                  })}
                </Notice>
              )}

              {p.enabled && (
                <FormField
                  label={t("admin:waveC.personalToken")}
                  htmlFor={`provider-token-${p.key}`}
                  description={t("personalTokenHelp", {
                    defaultValue:
                      "Paste your personal API token from your account settings on this service.",
                  })}
                >
                  <Input
                    id={`provider-token-${p.key}`}
                    type="password"
                    autoComplete="off"
                    disabled={busy}
                    value={token}
                    placeholder={
                      p.userAuthorized
                        ? t("replaceTokenPlaceholder", {
                            defaultValue: "Enter a new token to replace",
                          })
                        : t("enterTokenPlaceholder", {
                            defaultValue: "Personal API token",
                          })
                    }
                    onChange={(e) =>
                      setTokensByProvider((prev) => ({
                        ...prev,
                        [p.key]: e.target.value,
                      }))
                    }
                  />
                </FormField>
              )}

              <div className={styles.settingsActionsRow}>
                {p.enabled && (
                  <Button
                    type="button"
                    variant="primary"
                    disabled={busy || !token.trim()}
                    onClick={() => void update(p.key, false)}
                  >
                    {p.userAuthorized
                      ? t("updateConnection", { defaultValue: "Update token" })
                      : t("admin:waveC.connect")}
                  </Button>
                )}
                {p.userAuthorized && (
                  <Button
                    type="button"
                    disabled={busy}
                    onClick={() => setConfirmRevokeKey(p.key)}
                  >
                    {t("disconnect", { defaultValue: "Disconnect" })}
                  </Button>
                )}
              </div>
            </FormSection>
          );
        })
      )}
      <PersonalSyncAccountsSection />
      <ConfirmDialog
        open={confirmRevokeKey !== null}
        onOpenChange={(open) => {
          if (!open) setConfirmRevokeKey(null);
        }}
        title={t("disconnect", { defaultValue: "Disconnect" })}
        description={t("admin:waveC.revokeConfirm")}
        confirmLabel={t("disconnect", { defaultValue: "Disconnect" })}
        tone="danger"
        busy={busy}
        onConfirm={async () => {
          if (!confirmRevokeKey) return;
          const key = confirmRevokeKey;
          setConfirmRevokeKey(null);
          await update(key, true);
        }}
      />
    </SettingsPageShell>
  );
}
