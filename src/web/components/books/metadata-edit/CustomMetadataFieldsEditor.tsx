import { useTranslation } from "react-i18next";
import type { CustomFieldValueDto } from "@shared/custom-metadata-fields";
import { Checkbox, Input, Select } from "../../primitives";
import styles from "./metadata-edit.module.css";

interface CustomMetadataFieldsEditorProps {
  fields: CustomFieldValueDto[];
  getFieldValue: (key: string) => unknown;
  onFieldChange: (key: string, value: unknown) => void;
  disabled?: boolean;
}

function formatValueForInput(
  value: unknown,
  type: CustomFieldValueDto["type"],
): string {
  if (value === null || value === undefined) return "";
  if (type === "multi_select" && Array.isArray(value)) {
    return value.join(", ");
  }
  return String(value);
}

export function CustomMetadataFieldsEditor({
  fields,
  getFieldValue,
  onFieldChange,
  disabled = false,
}: CustomMetadataFieldsEditorProps) {
  const { t } = useTranslation("books");

  if (fields.length === 0) {
    return null;
  }

  return (
    <div className={styles.customFieldsEditor}>
      {fields.map((field) => {
        const value = getFieldValue(field.key);
        const inputId = `custom-field-${field.key}`;
        const options = field.options ?? [];

        return (
          <div key={field.key} className={styles.customFieldRow}>
            <label className={styles.customFieldLabel} htmlFor={inputId}>
              {field.displayName}
            </label>

            {field.type === "boolean" ? (
              <Checkbox
                id={inputId}
                isSelected={value === true}
                isDisabled={disabled}
                onChange={(selected) => onFieldChange(field.key, selected)}
              >
                {value === true
                  ? t("yes", { defaultValue: "Yes" })
                  : t("no", { defaultValue: "No" })}
              </Checkbox>
            ) : field.type === "select" && options.length > 0 ? (
              <Select
                id={inputId}
                value={typeof value === "string" ? value : ""}
                disabled={disabled}
                onChange={(e) =>
                  onFieldChange(field.key, e.target.value || null)
                }
              >
                <option value="">
                  {t("unsetOption", { defaultValue: "— Not set —" })}
                </option>
                {options.map((opt) => (
                  <option key={opt.key} value={opt.key}>
                    {opt.label}
                  </option>
                ))}
              </Select>
            ) : field.type === "multi_select" && options.length > 0 ? (
              <div
                style={{
                  display: "flex",
                  flexWrap: "wrap",
                  gap: "var(--space-2)",
                }}
              >
                {options.map((opt) => {
                  const selectedArr = Array.isArray(value)
                    ? (value as string[])
                    : [];
                  const isChecked = selectedArr.includes(opt.key);
                  return (
                    <Checkbox
                      key={opt.key}
                      isSelected={isChecked}
                      isDisabled={disabled}
                      onChange={(selected) => {
                        const next = selected
                          ? [...selectedArr, opt.key]
                          : selectedArr.filter((k) => k !== opt.key);
                        onFieldChange(field.key, next.length ? next : null);
                      }}
                    >
                      {opt.label}
                    </Checkbox>
                  );
                })}
              </div>
            ) : field.type === "number" ? (
              <Input
                id={inputId}
                type="number"
                disabled={disabled}
                value={formatValueForInput(value, field.type)}
                onChange={(e) => {
                  const raw = e.target.value.trim();
                  onFieldChange(field.key, raw === "" ? null : Number(raw));
                }}
              />
            ) : field.type === "date" ? (
              <Input
                id={inputId}
                type="date"
                disabled={disabled}
                value={formatValueForInput(value, field.type)}
                onChange={(e) =>
                  onFieldChange(field.key, e.target.value || null)
                }
              />
            ) : field.type === "multi_select" ? (
              <Input
                id={inputId}
                type="text"
                disabled={disabled}
                value={formatValueForInput(value, field.type)}
                placeholder={t("metadataCustomFieldMultiPlaceholder")}
                onChange={(e) => {
                  const parts = e.target.value
                    .split(",")
                    .map((p) => p.trim())
                    .filter(Boolean);
                  onFieldChange(field.key, parts.length ? parts : null);
                }}
              />
            ) : (
              <Input
                id={inputId}
                type="text"
                disabled={disabled}
                value={formatValueForInput(value, field.type)}
                onChange={(e) =>
                  onFieldChange(field.key, e.target.value || null)
                }
              />
            )}
          </div>
        );
      })}
    </div>
  );
}
