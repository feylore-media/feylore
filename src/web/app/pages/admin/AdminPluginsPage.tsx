import { useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router";
import { useTranslation } from "react-i18next";
import { api } from "../../api";
import type { PluginCapability } from "@shared/plugin-administration";
import { themeRegistry, THEME_CONTRACT_VERSION } from "../../../theme/registry";
import { AdminPage } from "./AdminPage";
import styles from "./admin-configuration.module.css";

export function AdminPluginsPage() {
  const { t } = useTranslation("admin"),
    [params, setParams] = useSearchParams();
  const [data, setData] = useState<PluginCapability[]>(),
    [error, setError] = useState("");
  const discovery = params.get("view") === "discovery",
    filter = params.get("filter") ?? "";
  useEffect(() => {
    let active = true;
    void api<{ data: PluginCapability[] }>("/admin/plugins")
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
  const visible = data?.filter(
    (c) =>
      !filter ||
      `${c.pluginId} ${c.id} ${c.modules.join(" ")}`.includes(
        filter.toLowerCase(),
      ),
  );
  return (
    <AdminPage title={t("plugins")} description={t("waveC.pluginsHelp")}>
      <nav className={styles.actions} aria-label={t("plugins")}>
        <Link to="?">{t("waveC.installed")}</Link>
        <Link to="?view=discovery">{t("waveC.discovery")}</Link>
      </nav>
      {error && <p role="alert">{error}</p>}
      <label className={styles.field}>
        {t("waveC.filter")}
        <input
          value={filter}
          onChange={(e) => {
            const p = new URLSearchParams(params);
            if (e.target.value) p.set("filter", e.target.value);
            else p.delete("filter");
            setParams(p);
          }}
        />
      </label>
      {discovery && <p>{t("waveC.discoveryHelp")}</p>}
      {!data ? (
        <p role="status">{t(error ? "tasks.error" : "waveC.loading")}</p>
      ) : (
        <ul className={styles.taskList}>
          {visible?.map((c) => (
            <li key={c.id}>
              <h2>{c.name ?? c.id}</h2>
              <p>
                {c.pluginId} / {c.available ? "Available" : "Unavailable"}
              </p>
              {c.unavailableReason && <p>{c.unavailableReason}</p>}
              <p>{c.modules.join(", ")}</p>
              <div className={styles.actions}>
                <Link to={c.settingsPath ?? "/admin/processing"}>
                  {t("waveC.settings")}
                </Link>
                <Link to="/admin/operations/tasks">
                  {t("tasks.definitions")}
                </Link>
              </div>
            </li>
          ))}
        </ul>
      )}
      {data && visible?.length === 0 && <p>{t("waveC.noMatches")}</p>}
      <h2>{t("waveC.themes")}</h2>
      <ul>
        {themeRegistry.map((theme) => (
          <li key={theme.id}>
            {theme.name} / {theme.id} / {theme.version} /{" "}
            {THEME_CONTRACT_VERSION} /{" "}
            <Link to="/admin/system/appearance">{t("waveC.settings")}</Link>
          </li>
        ))}
      </ul>
      <p>{t("waveC.plannedHelp")}</p>
    </AdminPage>
  );
}
