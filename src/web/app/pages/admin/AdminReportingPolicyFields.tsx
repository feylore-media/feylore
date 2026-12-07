import { useTranslation } from "react-i18next";
import type { PublicationReportingPolicy } from "@shared/ingestion-reporting";
import styles from "./admin-configuration.module.css";

export function AdminReportingPolicyFields({
  value,
  disabled,
  onChange,
  allowInheritance = false,
}: {
  value?: PublicationReportingPolicy;
  disabled: boolean;
  onChange: (value: PublicationReportingPolicy | undefined) => void;
  allowInheritance?: boolean;
}) {
  const { t } = useTranslation("ingest");
  const policy = value ?? {
    settledSummary: true,
    interventionSummary: true,
    recipientUserIds: [],
  };
  return (
    <fieldset disabled={disabled}>
      <legend>{t("reportingPolicy")}</legend>
      <p className={styles.hint}>{t("reportingGuarantees")}</p>
      {allowInheritance && (
        <label>
          <input
            type="checkbox"
            checked={value === undefined}
            onChange={(e) => onChange(e.target.checked ? undefined : policy)}
          />
          {t("inheritReporting")}
        </label>
      )}
      {(["settledSummary", "interventionSummary"] as const).map((key) => (
        <label key={key} className={styles.field}>
          <input
            type="checkbox"
            checked={policy[key]}
            disabled={allowInheritance && value === undefined}
            onChange={(e) => onChange({ ...policy, [key]: e.target.checked })}
          />
          {t(key)}
        </label>
      ))}
      <label className={styles.field}>
        {t("reportRecipients")}
        <input
          value={policy.recipientUserIds.join(",")}
          disabled={allowInheritance && value === undefined}
          onChange={(e) =>
            onChange({
              ...policy,
              recipientUserIds: e.target.value
                .split(",")
                .map((v) => v.trim())
                .filter(Boolean),
            })
          }
        />
      </label>
      <p className={styles.hint}>{t("reportRecipientPrivacy")}</p>
    </fieldset>
  );
}
