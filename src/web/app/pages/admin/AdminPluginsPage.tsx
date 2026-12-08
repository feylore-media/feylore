import { useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router";
import { useTranslation } from "react-i18next";
import { api } from "../../api";
import { usePermission } from "../../auth-context";
import { PERMISSIONS } from "@shared/permissions";
import type {
  PluginCapability,
  CapabilityImpact,
} from "@shared/plugin-administration";
import { themeRegistry, THEME_CONTRACT_VERSION } from "../../../theme/registry";
import { AdminPage } from "./AdminPage";
import { Button } from "../../../components/primitives";
import styles from "./admin-configuration.module.css";

export function AdminPluginsPage() {
  const { t } = useTranslation("admin"),
    [params, setParams] = useSearchParams();
  const [data, setData] = useState<PluginCapability[]>(),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false),
    [preview, setPreview] = useState<{
      id: string;
      impact: CapabilityImpact;
    }>();
  const canIntegrations = usePermission(PERMISSIONS.INTEGRATIONS_WRITE),
    canSettings = usePermission(PERMISSIONS.SYSTEM_SETTINGS_WRITE);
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
  async function inspect(id: string) {
    setBusy(true);
    setError("");
    try {
      const r = await api<{ data: CapabilityImpact }>(
        `/admin/plugins/${encodeURIComponent(id)}/impact`,
      );
      setPreview({ id, impact: r.data });
    } catch {
      setError(t("tasks.error"));
    } finally {
      setBusy(false);
    }
  }
  async function toggle(c: PluginCapability) {
    if (!preview || preview.id !== c.id) return;
    setBusy(true);
    try {
      const r = await api<{ data: PluginCapability[] }>(
        `/admin/plugins/${encodeURIComponent(c.id)}`,
        {
          method: "PUT",
          body: JSON.stringify({
            enabled: !c.enabled,
            token: preview.impact.token,
          }),
        },
      );
      setData(r.data);
      setPreview(undefined);
    } catch (e) {
      setError(e instanceof Error ? e.message : t("tasks.error"));
    } finally {
      setBusy(false);
    }
  }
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
              <h2>{c.id}</h2>
              <p>
                {c.pluginId} / {t(`waveC.${c.state}`)}
              </p>
              <p>
                {t("waveC.version", {
                  version: c.implementationVersion,
                  contract: c.contractVersion,
                })}{" "}
                / {c.stage} / {c.operation}
              </p>
              {c.unavailableReason && <p>{c.unavailableReason}</p>}
              {c.configurationStatus && (
                <p>
                  {t("waveC.configurationStatus", {
                    status: t(
                      `metadata:availability.${c.configurationStatus}`,
                      { defaultValue: c.configurationStatus },
                    ),
                  })}
                </p>
              )}
              <p>
                {c.modules.join(", ")} / {c.formats.join(", ")}
              </p>
              <details>
                <summary>{t("waveC.capabilityDetails")}</summary>
                <dl>
                  <dt>{t("waveC.permissions")}</dt>
                  <dd>{c.permissions.join(", ") || t("waveC.coreServices")}</dd>
                  <dt>{t("waveC.dependencies")}</dt>
                  <dd>{c.dependencies.join(", ") || t("waveC.none")}</dd>
                  <dt>{t("waveC.resource")}</dt>
                  <dd>
                    {c.resource} / {c.cancellation}
                  </dd>
                  <dt>{t("tasks.task")}</dt>
                  <dd>{c.tasks.join(", ") || t("waveC.pipelineOwned")}</dd>
                </dl>
              </details>
              <div className={styles.actions}>
                <Link to={c.settingsPath}>{t("waveC.settings")}</Link>
                <Link to="/admin/operations/tasks">
                  {t("tasks.definitions")}
                </Link>
                <Button disabled={busy} onClick={() => void inspect(c.id)}>
                  {t("waveC.impact")}
                </Button>
              </div>
              {preview?.id === c.id && (
                <section aria-label={t("waveC.impact")}>
                  <p>{t("waveC.impactCounts", { ...preview.impact })}</p>
                  <p>
                    {t("waveC.defaultImpact", {
                      modules: c.modules.join(", "),
                    })}
                  </p>
                  <ul>
                    {preview.impact.profiles.map((p) => (
                      <li key={p.id}>{p.name}</li>
                    ))}
                    {preview.impact.moduleSettings.map((m) => (
                      <li key={m}>{m}</li>
                    ))}
                    {preview.impact.dependencies.map((d) => (
                      <li key={d}>{d}</li>
                    ))}
                  </ul>
                  <p>{t("waveC.drainHelp")}</p>
                  {canIntegrations && canSettings && c.configurable && (
                    <Button disabled={busy} onClick={() => void toggle(c)}>
                      {t(
                        c.enabled
                          ? "waveC.confirmDisable"
                          : "waveC.confirmEnable",
                      )}
                    </Button>
                  )}
                  <Button onClick={() => setPreview(undefined)}>
                    {t("tasks.cancel")}
                  </Button>
                </section>
              )}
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
