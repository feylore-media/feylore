import { useState } from "react";
import { useTranslation } from "react-i18next";
import { api } from "../../../api";
import { Button, TextField } from "../../../../components/primitives";
import styles from "../../../../components/metadata/metadata-settings.module.css";
import type { ModuleSettings } from "./useMetadataModuleSettings";
import { usePermission } from "../../../auth-context";
import { PERMISSIONS } from "@shared/permissions";
import { ProviderOperationalDetails } from "./ProviderOperationalDetails";

export function MetadataProvidersSection({
  moduleData,
  message,
  setMessage,
  onReload,
}: {
  moduleData: ModuleSettings;
  message: { type: "ok" | "err"; text: string } | null;
  setMessage: (msg: { type: "ok" | "err"; text: string } | null) => void;
  onReload: () => Promise<void>;
}) {
  const { t } = useTranslation("metadata");
  const canWrite = usePermission(PERMISSIONS.METADATA_PROVIDERS_WRITE);
  const reportError = (error: unknown) =>
    setMessage({
      type: "err",
      text: error instanceof Error ? error.message : t("saveError"),
    });
  const [configuringKey, setConfiguringKey] = useState<string | null>(null);
  const [configDraft, setConfigDraft] = useState<Record<string, string>>({});

  async function toggleProvider(key: string, enabled: boolean) {
    await api(`/metadata/providers/${key}`, {
      method: "PATCH",
      body: JSON.stringify({ enabled }),
    });
    await onReload();
  }

  async function saveProviderConfig(key: string) {
    const config: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(configDraft)) {
      if (v) config[k] = v;
    }
    await api(`/metadata/providers/${key}`, {
      method: "PATCH",
      body: JSON.stringify({ config }),
    });
    setConfiguringKey(null);
    setConfigDraft({});
    await onReload();
    setMessage({ type: "ok", text: t("saveSuccess") });
  }

  async function testConnection(key: string) {
    const res = await api<{ data: { ok: boolean; message?: string } }>(
      `/metadata/providers/${key}/test`,
      { method: "POST" },
    );
    setMessage({
      type: res.data.ok ? "ok" : "err",
      text:
        res.data.message ??
        (res.data.ok ? t("connection.connected") : t("saveError")),
    });
    await onReload();
  }

  return (
    <>
      <p>{t("waveB.credentialsHelp")}</p>
      {message && (
        <p
          className={
            message.type === "ok" ? styles.messageSuccess : styles.messageError
          }
          role="status"
        >
          {message.text}
        </p>
      )}

      <section className={styles.section} aria-labelledby="metadata-sources">
        <h3 id="metadata-sources" className={styles.sectionTitle}>
          {t("sources")}
        </h3>
        <ul className={styles.sourceList}>
          {moduleData.providers.map((source) => {
            const isConfiguring = configuringKey === source.key;
            return (
              <li key={source.key} className={styles.sourceItem}>
                <div className={styles.sourceItemHeader}>
                  <div className={styles.sourceItemInfo}>
                    <p className={styles.sourceName}>{source.name}</p>
                    <p className={styles.sourceMeta}>
                      <span className={styles.badge}>
                        {t(`sourceType.${source.sourceType}`, {
                          defaultValue: source.sourceType,
                        })}
                      </span>
                      {" · "}
                      {t("fieldsCount", { count: source.fields.length })}
                      {source.region && ` · ${source.region.label}`}
                    </p>
                    <p className={styles.sourceStatus}>
                      {t(source.enabled ? "waveB.enabled" : "waveB.disabled")}
                      {" · "}
                      <span
                        className={
                          source.connectionStatus === "connected"
                            ? styles.statusOk
                            : source.availabilityStatus === "connection_error"
                              ? styles.statusError
                              : styles.statusWarn
                        }
                      >
                        {t(`availability.${source.availabilityStatus}`, {
                          defaultValue: source.availabilityStatus,
                        })}
                        {source.connectionStatus !== "unknown" &&
                          ` · ${t(`connection.${source.connectionStatus}`)}`}
                      </span>
                    </p>
                  </div>
                  <div className={styles.sourceItemControls}>
                    <label>
                      <input
                        type="checkbox"
                        checked={source.enabled}
                        disabled={!source.implemented || !canWrite}
                        onChange={(e) =>
                          void toggleProvider(
                            source.key,
                            e.target.checked,
                          ).catch(reportError)
                        }
                      />
                      {t("enableSource")}
                    </label>
                    {source.configSchema && source.configSchema.length > 0 && (
                      <button
                        type="button"
                        className={
                          isConfiguring
                            ? styles.configureLinkActive
                            : styles.configureLink
                        }
                        aria-expanded={isConfiguring}
                        onClick={() => {
                          setConfiguringKey(isConfiguring ? null : source.key);
                          setConfigDraft({});
                        }}
                      >
                        {t("configure")}
                      </button>
                    )}
                  </div>
                </div>
                {isConfiguring && source.configSchema && (
                  <div className={styles.sourceConfigDisclosure}>
                    <div className={styles.sourceConfigFields}>
                      {source.configSchema.map((field) => (
                        <TextField
                          key={field.key}
                          id={`config-${source.key}-${field.key}`}
                          label={field.label}
                          type={field.type === "secret" ? "password" : "text"}
                          value={configDraft[field.key] ?? ""}
                          onChange={(e) =>
                            setConfigDraft((d) => ({
                              ...d,
                              [field.key]: e.target.value,
                            }))
                          }
                          placeholder={
                            source.configured && field.type === "secret"
                              ? "••••••••"
                              : undefined
                          }
                        />
                      ))}
                    </div>
                    <div className={styles.sourceConfigActions}>
                      <Button
                        type="button"
                        variant="primary"
                        disabled={!canWrite}
                        onClick={() =>
                          void saveProviderConfig(source.key).catch(reportError)
                        }
                      >
                        {t("save")}
                      </Button>
                      {source.implemented && (
                        <Button
                          type="button"
                          disabled={!canWrite}
                          onClick={() =>
                            void testConnection(source.key).catch(reportError)
                          }
                        >
                          {t("testConnection")}
                        </Button>
                      )}
                      <Button
                        type="button"
                        onClick={() => {
                          setConfiguringKey(null);
                          setConfigDraft({});
                        }}
                      >
                        {t("cancel")}
                      </Button>
                    </div>
                    <details className={styles.sourceCapabilities}>
                      <summary>{t("capabilities")}</summary>
                      <ul>
                        {source.fields.map((f) => (
                          <li key={f}>{f}</li>
                        ))}
                      </ul>
                    </details>
                  </div>
                )}
                <details className={styles.sourceCapabilities}>
                  <summary>{t("capabilities")}</summary>
                  <p>
                    {source.key} ·{" "}
                    {source.upstreamId ?? t("waveB.descriptorOnly")} ·{" "}
                    {source.implementationVersion ?? "—"} ·{" "}
                    {source.contractVersion}
                  </p>
                  <p>
                    {t("waveB.modules")}: {source.mediaModules.join(", ")}
                  </p>
                  <p>
                    {t("waveB.methods")}:{" "}
                    {source.lookupMethods?.join(", ") ?? "—"}
                  </p>
                  <p>
                    {t("waveB.artwork")}: {String(source.artwork ?? false)} ·{" "}
                    {t("waveB.ratings")}: {String(source.ratings ?? false)}
                  </p>
                  <p>
                    {t("waveB.datasets")}:{" "}
                    {source.datasets?.map((d) => d.name).join(", ") || "—"}
                  </p>
                  <p>{source.fields.join(", ")}</p>
                  <ul>
                    {source.providerFields?.map((field) => (
                      <li key={field.key}>
                        {field.label} · {field.kind}
                      </li>
                    ))}
                  </ul>
                  {source.implemented && (
                    <>
                      <button
                        type="button"
                        disabled={!canWrite}
                        onClick={() =>
                          void testConnection(source.key).catch(reportError)
                        }
                      >
                        {t("testConnection")}
                      </button>
                      <ProviderOperationalDetails providerKey={source.key} />
                    </>
                  )}
                </details>
              </li>
            );
          })}
        </ul>
      </section>
    </>
  );
}
