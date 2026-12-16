import { useEffect, useState } from "react";
import { Link } from "react-router";
import { useTranslation } from "react-i18next";
import { api, formatApiError } from "../api";
import { usePermission } from "../auth-context";
import { PERMISSIONS } from "@shared/permissions";
import type { ExternalProviderInfo } from "@shared/ratings";
import { Button } from "../../components/primitives";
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
    if (revoke && !window.confirm(t("admin:waveC.revokeConfirm"))) return;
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
        <p>{t("settings:loading")}</p>
      ) : (
        data.map((p) => {
          const token = tokensByProvider[p.key] ?? "";
          return (
            <fieldset
              key={p.key}
              disabled={busy}
              className={styles.settingsSection}
            >
              <legend>{p.label}</legend>
              <p className={styles.lead}>
                {t(
                  p.userAuthorized
                    ? "admin:waveC.connected"
                    : "admin:waveC.disconnected",
                )}{" "}
                /{" "}
                {t(p.enabled ? "admin:waveC.enabled" : "admin:waveC.disabled")}
              </p>
              {canWrite && (
                <>
                  {p.enabled && (
                    <div className={styles.settingsField}>
                      <label htmlFor={`provider-token-${p.key}`}>
                        {t("admin:waveC.personalToken")}
                      </label>
                      <input
                        id={`provider-token-${p.key}`}
                        type="password"
                        autoComplete="off"
                        value={token}
                        onChange={(e) =>
                          setTokensByProvider((prev) => ({
                            ...prev,
                            [p.key]: e.target.value,
                          }))
                        }
                      />
                    </div>
                  )}
                  <div className={styles.settingsCompactRow}>
                    {p.enabled && (
                      <Button
                        type="button"
                        variant="primary"
                        disabled={!token.trim()}
                        onClick={() => void update(p.key, false)}
                      >
                        {t("admin:waveC.connect")}
                      </Button>
                    )}
                    {p.userAuthorized && (
                      <Button
                        type="button"
                        onClick={() => void update(p.key, true)}
                      >
                        {t("admin:waveC.revoke")}
                      </Button>
                    )}
                  </div>
                </>
              )}
            </fieldset>
          );
        })
      )}
    </SettingsPageShell>
  );
}
