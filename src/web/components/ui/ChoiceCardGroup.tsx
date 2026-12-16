import { Label, Radio, RadioGroup } from "react-aria-components";
import styles from "./forms.module.css";

export interface ChoiceCardOption<T extends string = string> {
  value: T;
  label: string;
  description?: string;
  preview?: React.ReactNode;
  disabled?: boolean;
}

export interface ChoiceCardGroupProps<T extends string = string> {
  label?: string;
  "aria-label"?: string;
  name?: string;
  value: T;
  onChange: (value: T) => void;
  options: readonly ChoiceCardOption<T>[];
  columns?: "auto" | 2 | 3;
  isDisabled?: boolean;
  className?: string;
}

/**
 * Shared visual selection card group built on React Aria RadioGroup.
 * Reserved for meaningful visual choices (themes, color modes, availability, layouts).
 */
export function ChoiceCardGroup<T extends string = string>({
  label,
  "aria-label": ariaLabel,
  name,
  value,
  onChange,
  options,
  columns = "auto",
  isDisabled = false,
  className = "",
}: ChoiceCardGroupProps<T>) {
  const gridClass =
    columns === 2
      ? styles.choiceCardGrid2
      : columns === 3
        ? styles.choiceCardGrid3
        : styles.choiceCardGridAuto;

  return (
    <RadioGroup
      name={name}
      value={value}
      onChange={(next) => onChange(next as T)}
      isDisabled={isDisabled}
      aria-label={!label ? ariaLabel : undefined}
      className={`${styles.choiceCardGroup} ${className}`}
    >
      {label ? <Label className={styles.label}>{label}</Label> : null}
      <div className={gridClass}>
        {options.map((opt) => (
          <Radio
            key={opt.value}
            value={opt.value}
            isDisabled={opt.disabled}
            className={styles.choiceCard}
          >
            {opt.preview ? (
              <div className={styles.choiceCardPreview}>{opt.preview}</div>
            ) : null}
            <span className={styles.choiceCardTitle}>{opt.label}</span>
            {opt.description ? (
              <span className={styles.choiceCardDescription}>
                {opt.description}
              </span>
            ) : null}
          </Radio>
        ))}
      </div>
    </RadioGroup>
  );
}
