import { useEffect, useState } from "react";
import { Link } from "react-router";
import { useTranslation } from "react-i18next";
import { api, formatApiError } from "../api";
import { usePermission } from "../auth-context";
import { PERMISSIONS } from "@shared/permissions";
import type { ExternalProviderInfo } from "@shared/ratings";
import { Button, Input } from "../../components/primitives";
import {
  Badge,
  ConfirmDialog,
  FormField,
  FormSection,
  StatusIndicator,
} from "../../components/ui";
import { LoadingState } from "../../components/states";
import styles from "./pages.module.css";
import {
  SettingsFeedbackBanner,
  SettingsPageHeader,
  SettingsPageShell,
} from "../../components/settings/SettingsScaffold";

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
  const canWrite = usePermission(PERMISSIONS.BOOKS_WRITE);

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
        description={t("admin:waveC.connectionsHelp")}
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
          return (
            <FormSection key={p.key} title={p.label}>
              <div className={styles.settingsCompactRow}>
                <Badge role="info">
                  {t("connectionCapabilityPosting", {
                    defaultValue: "Review posting",
                  })}
                </Badge>
                <StatusIndicator
                  role={p.userAuthorized ? "success" : "neutral"}
                  variant="dot"
                  label={t(
                    p.userAuthorized
                      ? "admin:waveC.connected"
                      : "admin:waveC.disconnected",
                  )}
                />
                <StatusIndicator
                  role={p.enabled ? "accent" : "neutral"}
                  variant="soft"
                  label={t(
                    p.enabled ? "admin:waveC.enabled" : "admin:waveC.disabled",
                  )}
                />
              </div>
              {canWrite && (
                <>
                  {p.enabled && (
                    <FormField
                      label={t("admin:waveC.personalToken")}
                      htmlFor={`provider-token-${p.key}`}
                    >
                      <Input
                        id={`provider-token-${p.key}`}
                        type="password"
                        autoComplete="off"
                        disabled={busy}
                        value={token}
                        onChange={(e) =>
                          setTokensByProvider((prev) => ({
                            ...prev,
                            [p.key]: e.target.value,
                          }))
                        }
                      />
                    </FormField>
                  )}
                  <div className={styles.settingsCompactRow}>
                    {p.enabled && (
                      <Button
                        type="button"
                        variant="primary"
                        disabled={busy || !token.trim()}
                        onClick={() => void update(p.key, false)}
                      >
                        {t("admin:waveC.connect")}
                      </Button>
                    )}
                    {p.userAuthorized && (
                      <Button
                        type="button"
                        disabled={busy}
                        onClick={() => setConfirmRevokeKey(p.key)}
                      >
                        {t("admin:waveC.revoke")}
                      </Button>
                    )}
                  </div>
                </>
              )}
            </FormSection>
          );
        })
      )}
      <ConfirmDialog
        open={confirmRevokeKey !== null}
        onOpenChange={(open) => {
          if (!open) setConfirmRevokeKey(null);
        }}
        title={t("admin:waveC.revoke")}
        description={t("admin:waveC.revokeConfirm")}
        confirmLabel={t("admin:waveC.revoke")}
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
