import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { usePermission } from "../../../auth-context";
import { api } from "../../../api";
import { PERMISSIONS } from "@shared/permissions";
import type { MediaModuleId } from "@shared/media-modules";
import type { MetadataMatchingRules } from "@shared/metadata-settings";
import { useMetadataModuleSettings } from "./useMetadataModuleSettings";
import { MetadataRuleControls } from "./MetadataRuleControls";
import styles from "../admin-configuration.module.css";
import { useAdminDraftGuard } from "../useAdminDraftGuard";
import { Link } from "react-router";

export function MetadataUpdatePolicies({
  moduleId,
}: {
  moduleId: MediaModuleId;
}) {
  const { t } = useTranslation("metadata");
  const canWrite = usePermission(PERMISSIONS.METADATA_PROVIDERS_WRITE);
  const { moduleData, loadError, reload } = useMetadataModuleSettings(moduleId);
  const [value, setValue] = useState<MetadataMatchingRules | null>(null);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  useAdminDraftGuard(
    !!value &&
      !!moduleData &&
      JSON.stringify(value) !== JSON.stringify(moduleData.matchingRules),
  );
  useEffect(() => {
    setValue(moduleData?.matchingRules ?? null);
  }, [moduleData]);
  async function save() {
    setBusy(true);
    try {
      await api(`/metadata/settings/${moduleId}/matching`, {
        method: "PATCH",
        body: JSON.stringify({
          updatePolicy: value?.updatePolicy ?? "replace",
          preserveArtwork: value?.preserveArtwork ?? false,
          fieldUpdatePolicies: value?.fieldUpdatePolicies ?? {},
        }),
      });
      await reload();
      setMessage(t("saveSuccess"));
    } catch (error) {
      setMessage(error instanceof Error ? error.message : t("saveError"));
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className={styles.panel}>
      <h3>{t("waveB.updatePolicy")}</h3>
      {moduleData && (
        <p>
          {t("waveB.effectiveStrategy", {
            strategy: t(
              `waveB.${moduleData.matchingRules.strategy ?? "consensus"}`,
            ),
            module: moduleId,
          })}{" "}
          <Link to={`/admin/metadata/aggregation/${moduleId}`}>
            {t("waveB.reconciliationSettings")}
          </Link>
        </p>
      )}
      {loadError && <p role="alert">{loadError}</p>}
      {moduleData && value && (
        <fieldset disabled={!canWrite || busy}>
          <MetadataRuleControls
            moduleData={moduleData}
            value={value}
            onChange={setValue}
            updateOnly
          />
          <div className={styles.actions}>
            <button
              type="button"
              disabled={
                JSON.stringify(value) ===
                JSON.stringify(moduleData.matchingRules)
              }
              onClick={() => void save()}
            >
              {t("save")}
            </button>
            <button
              type="button"
              onClick={() => setValue(moduleData.matchingRules)}
            >
              {t("cancel")}
            </button>
          </div>
        </fieldset>
      )}
      {message && <p role="status">{message}</p>}
    </section>
  );
}
