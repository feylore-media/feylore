import { useTranslation } from "react-i18next";
import {
  STORAGE_POLICY_PRESETS,
  type IngestionStoragePolicy,
} from "@shared/storage-policy";
import { AdminMountSelect } from "./AdminMountSelector";
import styles from "./admin-configuration.module.css";

export function AdminStoragePolicyFields({
  value,
  disabled,
  onChange,
  allowInheritance = false,
}: {
  value?: IngestionStoragePolicy;
  disabled: boolean;
  onChange: (value: IngestionStoragePolicy | undefined) => void;
  allowInheritance?: boolean;
}) {
  const { t } = useTranslation("admin");
  const policy = value ?? {
    operation: "copy",
    retention: { mode: "preserve" },
  };
  function update(patch: Partial<IngestionStoragePolicy>) {
    onChange({ ...policy, ...patch });
  }
  return (
    <fieldset disabled={disabled}>
      <legend>{t("storagePolicyLegend")}</legend>
      {allowInheritance && (
        <label className={styles.field}>
          <input
            type="checkbox"
            checked={!!value}
            onChange={(event) =>
              onChange(event.target.checked ? policy : undefined)
            }
          />
          {t("storagePolicyOverride")}
        </label>
      )}
      {(!allowInheritance || value) && (
        <>
          <label className={styles.field}>
            {t("storagePreset")}
            <select
              value=""
              onChange={(event) => {
                const preset = STORAGE_POLICY_PRESETS.find(
                  (entry) => entry.id === event.target.value,
                );
                if (preset) onChange(structuredClone(preset.policy));
              }}
            >
              <option value="">{t("storagePresetChoose")}</option>
              {STORAGE_POLICY_PRESETS.map((preset) => (
                <option key={preset.id} value={preset.id}>
                  {t(preset.i18nKey)}
                </option>
              ))}
            </select>
          </label>
          <label className={styles.field}>
            {t("storagePolicyOperation")}
            <select
              value={policy.operation}
              onChange={(event) => {
                const operation = event.target
                  .value as IngestionStoragePolicy["operation"];
                update({
                  operation,
                  retention:
                    operation === "move"
                      ? { mode: "retire" }
                      : operation === "reference"
                        ? { mode: "preserve" }
                        : policy.retention,
                });
              }}
            >
              <option value="copy">{t("storagePolicyCopy")}</option>
              <option value="move">{t("storagePolicyMove")}</option>
              <option value="reference">{t("storagePolicyReference")}</option>
              <option value="hardlink">{t("storagePolicyHardlink")}</option>
            </select>
          </label>
          <AdminMountSelect
            label={t("storagePolicyDestination")}
            emptyLabel={t("storagePolicyLibraryDestination")}
            value={policy.destinationStorageLocationId ?? ""}
            disabled={disabled}
            onChange={(id) =>
              update({ destinationStorageLocationId: id || undefined })
            }
          />
          <label className={styles.field}>
            {t("storagePolicyRetention")}
            <select
              value={policy.retention.mode}
              disabled={
                disabled ||
                policy.operation === "move" ||
                policy.operation === "reference"
              }
              onChange={(event) =>
                update({
                  retention: {
                    mode: event.target
                      .value as IngestionStoragePolicy["retention"]["mode"],
                    ...(event.target.value === "period" ? { days: 30 } : {}),
                  },
                })
              }
            >
              <option value="preserve">{t("storagePolicyPreserve")}</option>
              <option value="archive">{t("storagePolicyArchive")}</option>
              <option value="retire">{t("storagePolicyRetire")}</option>
              <option value="period">{t("storagePolicyPeriod")}</option>
            </select>
          </label>
          {policy.retention.mode === "period" && (
            <label className={styles.field}>
              {t("storagePolicyDays")}
              <input
                type="number"
                min={1}
                max={3650}
                value={policy.retention.days ?? 30}
                onChange={(event) =>
                  update({
                    retention: {
                      ...policy.retention,
                      days: Number(event.target.value),
                    },
                  })
                }
              />
            </label>
          )}
          {policy.retention.mode === "archive" && (
            <AdminMountSelect
              label={t("storagePolicyArchiveMount")}
              emptyLabel={t("storagePolicyPublicationDestination")}
              managedOnly
              value={policy.retention.archiveStorageLocationId ?? ""}
              disabled={disabled}
              onChange={(id) =>
                update({
                  retention: {
                    ...policy.retention,
                    archiveStorageLocationId: id || undefined,
                  },
                })
              }
            />
          )}
          <p className={styles.hint}>{t("storagePolicyHint")}</p>
        </>
      )}
    </fieldset>
  );
}
