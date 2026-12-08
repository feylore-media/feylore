import { useEffect, useState } from "react";
import { Link } from "react-router";
import { useTranslation } from "react-i18next";
import { api } from "../../api";
import { usePermission } from "../../auth-context";
import { PERMISSIONS } from "@shared/permissions";
import { AdminPage } from "./AdminPage";
import { Button } from "../../../components/primitives";
import styles from "./admin-configuration.module.css";

export function AdminIntegrationsPage() {
  const { t } = useTranslation("admin");
  const [data, setData] = useState<
      {
        key: string;
        label: string;
        enabled: boolean;
        settingsPath: string;
        personalPath: string;
      }[]
    >(),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false);
  const integrations = usePermission(PERMISSIONS.INTEGRATIONS_WRITE),
    settings = usePermission(PERMISSIONS.SYSTEM_SETTINGS_WRITE);
  useEffect(() => {
    let active = true;
    void api<{ data: NonNullable<typeof data> }>("/admin/integration-catalog")
      .then((r) => {
        if (active) setData(r.data);
      })
      .catch(() => {
        if (active) setError(t("tasks.error"));
      });
    return () => {
      active = false;
    };
  }, [t]);
  return (
    <AdminPage
      title={t("integrations")}
      description={t("waveC.integrationsHelp")}
    >
      {error && <p role="alert">{error}</p>}
      {!data ? (
        <p role="status">{t(error ? "tasks.error" : "waveC.loading")}</p>
      ) : (
        <ul className={styles.taskList}>
          {data.map((p) => (
            <li key={p.key}>
              <h2>{p.label}</h2>
              <p>{t(p.enabled ? "waveC.enabled" : "waveC.disabled")}</p>
              <p>{t("waveC.reviewScope")}</p>
              <p>{t("waveC.integrationMetrics")}</p>
              <div className={styles.actions}>
                <Link to={p.settingsPath}>{t("waveC.settings")}</Link>
                <Link to={p.personalPath}>
                  {t("waveC.personalConnections")}
                </Link>
                {integrations && settings && (
                  <Button
                    disabled={busy}
                    onClick={() => {
                      if (!window.confirm(t("waveC.integrationConfirm")))
                        return;
                      setBusy(true);
                      void api(`/admin/integration-catalog/${p.key}`, {
                        method: "PUT",
                        body: JSON.stringify({ enabled: !p.enabled }),
                      })
                        .then(() =>
                          setData(
                            data.map((row) =>
                              row.key === p.key
                                ? { ...row, enabled: !row.enabled }
                                : row,
                            ),
                          ),
                        )
                        .catch(() => setError(t("tasks.error")))
                        .finally(() => setBusy(false));
                    }}
                  >
                    {t(
                      p.enabled
                        ? "waveC.confirmDisable"
                        : "waveC.confirmEnable",
                    )}
                  </Button>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
      <p>{t("waveC.providerSeparation")}</p>
      <Link to="/admin/metadata/providers">{t("waveC.providers")}</Link>
      <p>{t("waveC.unsupportedIntegrations")}</p>
    </AdminPage>
  );
}
