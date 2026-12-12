import {
  Button as AriaButton,
  Input,
  Label,
  NumberField as AriaNumberField,
  Group,
} from "react-aria-components";
import styles from "./forms.module.css";

export function NumberField({
  label,
  value,
  onChange,
  minValue,
  maxValue,
  step,
  isDisabled,
  className = "",
}: {
  label: string;
  value?: number;
  onChange?: (value: number) => void;
  minValue?: number;
  maxValue?: number;
  step?: number;
  isDisabled?: boolean;
  className?: string;
}) {
  return (
    <AriaNumberField
      value={value}
      onChange={onChange}
      minValue={minValue}
      maxValue={maxValue}
      step={step}
      isDisabled={isDisabled}
      className={`${styles.numberField} ${className}`}
    >
      <Label className={styles.label}>{label}</Label>
      <Group className={styles.numberGroup}>
        <AriaButton slot="decrement" className={styles.numberButton}>
          −
        </AriaButton>
        <Input className={styles.numberInput} />
        <AriaButton slot="increment" className={styles.numberButton}>
          +
        </AriaButton>
      </Group>
    </AriaNumberField>
  );
}
