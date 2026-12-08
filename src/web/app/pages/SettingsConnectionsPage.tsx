import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { api } from "../api";
import { usePermission } from "../auth-context";
import { PERMISSIONS } from "@shared/permissions";
import type { ExternalProviderInfo } from "@shared/ratings";
import { Button } from "../../components/primitives";
import styles from "./admin/admin-configuration.module.css";

export function SettingsConnectionsPage() {
  const { t } = useTranslation("admin"),
    [data, setData] = useState<ExternalProviderInfo[]>(),
    [token, setToken] = useState(""),
    [message, setMessage] = useState(""),
    [busy, setBusy] = useState(false);
  const canWrite = usePermission(PERMISSIONS.BOOKS_WRITE);
  useEffect(() => {
    let active = true;
    void api<{ data: ExternalProviderInfo[] }>("/account/connections")
      .then((r) => {
        if (active) setData(r.data);
      })
      .catch(() => {
        if (active) setMessage(t("tasks.error"));
      });
    return () => {
      active = false;
    };
  }, [t]);
  async function update(key: string, revoke: boolean) {
    if (revoke && !window.confirm(t("waveC.revokeConfirm"))) return;
    setBusy(true);
    setMessage("");
    try {
      await api(`/reviews/external/credentials${revoke ? `/${key}` : ""}`, {
        method: revoke ? "DELETE" : "POST",
        ...(revoke
          ? {}
          : { body: JSON.stringify({ providerKey: key, token }) }),
      });
      setToken("");
      const r = await api<{ data: ExternalProviderInfo[] }>(
        "/account/connections",
      );
      setData(r.data);
      setMessage(t("tasks.saved"));
    } catch {
      setMessage(t("tasks.error"));
    } finally {
      setBusy(false);
    }
  }
  return (
    <section>
      <h1>{t("waveC.personalConnections")}</h1>
      <p>{t("waveC.connectionsHelp")}</p>
      {message && <p role="status">{message}</p>}
      {!data ? (
        <p>{t("waveC.loading")}</p>
      ) : (
        data.map((p) => (
          <fieldset key={p.key} disabled={busy}>
            <legend>{p.label}</legend>
            <p>
              {t(p.userAuthorized ? "waveC.connected" : "waveC.disconnected")} /{" "}
              {t(p.enabled ? "waveC.enabled" : "waveC.disabled")}
            </p>
            {canWrite && (
              <>
                {p.enabled && (
                  <label className={styles.field}>
                    {t("waveC.personalToken")}
                    <input
                      type="password"
                      autoComplete="off"
                      value={token}
                      onChange={(e) => setToken(e.target.value)}
                    />
                  </label>
                )}
                {p.enabled && (
                  <Button
                    disabled={!token.trim()}
                    onClick={() => void update(p.key, false)}
                  >
                    {t("waveC.connect")}
                  </Button>
                )}
                <Button onClick={() => void update(p.key, true)}>
                  {t("waveC.revoke")}
                </Button>
              </>
            )}
          </fieldset>
        ))
      )}
    </section>
  );
}
