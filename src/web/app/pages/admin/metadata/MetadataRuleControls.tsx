import { useTranslation } from "react-i18next";
import type { MetadataMatchingRules } from "@shared/metadata-settings";
import type { CanonicalFieldId } from "@shared/metadata-fields";
import type { ModuleSettings } from "./useMetadataModuleSettings";
import styles from "../admin-configuration.module.css";

const strategies = ["consensus", "weighted", "priority"] as const;
const policies = ["replace", "fill-missing", "preserve"] as const;
const collections = new Set([
  "authors",
  "contributors",
  "genres",
  "tags",
  "cast",
  "alternateNames",
  "identifiers",
]);
export function MetadataRuleControls({
  value,
  onChange,
  moduleData,
  updateOnly = false,
}: {
  value: MetadataMatchingRules;
  onChange: (value: MetadataMatchingRules) => void;
  moduleData: ModuleSettings;
  updateOnly?: boolean;
}) {
  const { t } = useTranslation("metadata");
  return (
    <div className={styles.stack}>
      <p>{t(updateOnly ? "waveB.updateHelp" : "waveB.reconciliationHelp")}</p>
      <label className={styles.field}>
        {t(updateOnly ? "waveB.updatePolicy" : "waveB.strategy")}
        <select
          value={
            updateOnly
              ? (value.updatePolicy ?? "replace")
              : (value.strategy ?? "consensus")
          }
          onChange={(e) =>
            onChange({
              ...value,
              [updateOnly ? "updatePolicy" : "strategy"]: e.target.value,
            })
          }
        >
          {(updateOnly ? policies : strategies).map((key) => (
            <option key={key} value={key}>
              {t(`waveB.${key}`)}
            </option>
          ))}
        </select>
      </label>
      {updateOnly ? (
        <label>
          <input
            type="checkbox"
            checked={value.preserveArtwork ?? false}
            onChange={(e) =>
              onChange({ ...value, preserveArtwork: e.target.checked })
            }
          />{" "}
          {t("waveB.preserveArtwork")}
        </label>
      ) : (
        <>
          <p>{t("waveB.tieHelp")}</p>
          <div className={styles.grid}>
            {moduleData.providers.map((provider) => (
              <label key={provider.key} className={styles.field}>
                {t("waveB.providerWeight", { provider: provider.name })}
                <input
                  type="number"
                  min="0"
                  max="100"
                  step="0.1"
                  value={value.providerWeights?.[provider.key] ?? 1}
                  onChange={(e) =>
                    onChange({
                      ...value,
                      providerWeights: {
                        ...value.providerWeights,
                        [provider.key]: Number(e.target.value),
                      },
                    })
                  }
                />
              </label>
            ))}
          </div>
        </>
      )}
      <details>
        <summary>
          {t(updateOnly ? "waveB.fieldUpdateRules" : "waveB.fieldRules")}
        </summary>
        <div className={styles.stack}>
          {moduleData.fieldPriorities.map((field) => {
            const id = field.fieldId as CanonicalFieldId;
            return (
              <div key={id}>
                <label className={styles.field}>
                  {field.label}
                  <select
                    value={
                      updateOnly
                        ? (value.fieldUpdatePolicies?.[id] ?? "")
                        : (value.fieldStrategies?.[id] ?? "")
                    }
                    onChange={(e) => {
                      if (updateOnly) {
                        const next = { ...value.fieldUpdatePolicies };
                        if (e.target.value)
                          next[id] = e.target
                            .value as (typeof policies)[number];
                        else delete next[id];
                        onChange({ ...value, fieldUpdatePolicies: next });
                      } else {
                        const next = { ...value.fieldStrategies };
                        if (e.target.value)
                          next[id] = e.target.value as
                            (typeof strategies)[number] | "union";
                        else delete next[id];
                        onChange({ ...value, fieldStrategies: next });
                      }
                    }}
                  >
                    <option value="">{t("waveB.inherit")}</option>
                    {(updateOnly
                      ? policies
                      : [
                          ...strategies,
                          ...(collections.has(id) ? ["union"] : []),
                        ]
                    ).map((key) => (
                      <option value={key} key={key}>
                        {t(`waveB.${key}`)}
                      </option>
                    ))}
                  </select>
                </label>
                {!updateOnly && (
                  <details>
                    <summary>{t("waveB.fieldWeights")}</summary>
                    <div className={styles.grid}>
                      {[
                        ...new Set([
                          ...field.providerSourceOrder,
                          ...field.unorderedEligibleProviders,
                        ]),
                      ].map((key) => (
                        <label className={styles.field} key={key}>
                          {moduleData.providers.find((p) => p.key === key)
                            ?.name ?? key}
                          <input
                            type="number"
                            min="0"
                            max="100"
                            step="0.1"
                            value={
                              value.fieldProviderWeights?.[id]?.[key] ??
                              value.providerWeights?.[key] ??
                              1
                            }
                            onChange={(e) =>
                              onChange({
                                ...value,
                                fieldProviderWeights: {
                                  ...value.fieldProviderWeights,
                                  [id]: {
                                    ...value.fieldProviderWeights?.[id],
                                    [key]: Number(e.target.value),
                                  },
                                },
                              })
                            }
                          />
                          <button
                            type="button"
                            disabled={
                              !Object.hasOwn(
                                value.fieldProviderWeights?.[id] ?? {},
                                key,
                              )
                            }
                            aria-label={t("waveB.inheritFieldWeightFor", {
                              field: field.label,
                              provider:
                                moduleData.providers.find(
                                  (provider) => provider.key === key,
                                )?.name ?? key,
                            })}
                            onClick={() => {
                              const fields = { ...value.fieldProviderWeights };
                              const weights = { ...fields[id] };
                              delete weights[key];
                              if (Object.keys(weights).length)
                                fields[id] = weights;
                              else delete fields[id];
                              onChange({
                                ...value,
                                fieldProviderWeights: fields,
                              });
                            }}
                          >
                            {t("waveB.inheritWeight")}
                          </button>
                        </label>
                      ))}
                    </div>
                  </details>
                )}
              </div>
            );
          })}
        </div>
      </details>
    </div>
  );
}
