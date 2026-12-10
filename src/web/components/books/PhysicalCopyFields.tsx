import styles from "./physical-media.module.css";
import { useId } from "react";
import { useTranslation } from "react-i18next";
import type { PhysicalCopyDetails } from "@shared/physical-registration";
import { Input } from "../primitives";

export function PhysicalCopyFields({
  value,
  onChange,
  locations,
  disabled,
}: {
  value: PhysicalCopyDetails;
  onChange: (value: PhysicalCopyDetails) => void;
  locations: string[];
  disabled: boolean;
}) {
  const { t } = useTranslation("books");
  const id = useId();
  const fields = [
    ["format", "physicalFormat", 80],
    ["edition", "physicalEdition", 250],
    ["location", "physicalLocation", 120],
    ["condition", "physicalCondition", 120],
    ["signer", "physicalSigner", 250],
    ["notes", "physicalNotes", 2000],
  ] as const;
  return (
    <div className={styles.copyFields}>
      {fields.map(([key, label, maxLength]) => (
        <label key={key} htmlFor={`${id}-${key}`}>
          {t(label)}
          <Input
            id={`${id}-${key}`}
            value={value[key] ?? ""}
            maxLength={maxLength}
            disabled={disabled}
            list={key === "location" ? `${id}-locations` : undefined}
            onChange={(e) =>
              onChange({ ...value, [key]: e.target.value || null })
            }
          />
        </label>
      ))}
      <datalist id={`${id}-locations`}>
        {locations.map((location) => (
          <option key={location} value={location} />
        ))}
      </datalist>
      <label>
        <input
          type="checkbox"
          checked={value.isSigned ?? false}
          disabled={disabled}
          onChange={(e) => onChange({ ...value, isSigned: e.target.checked })}
        />{" "}
        {t("physicalSignedLabel")}
      </label>
      <label htmlFor={`${id}-number`}>
        {t("physicalCopyNumberLabel")}
        <Input
          id={`${id}-number`}
          type="number"
          min={1}
          value={value.copyNumber ?? ""}
          disabled={disabled}
          onChange={(e) =>
            onChange({
              ...value,
              copyNumber: e.target.value ? Number(e.target.value) : null,
            })
          }
        />
      </label>
    </div>
  );
}
