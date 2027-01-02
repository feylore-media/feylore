import { parseTime, Time } from "@internationalized/date";
import {
  DateInput,
  DateSegment,
  Label,
  TimeField as AriaTimeField,
} from "react-aria-components";
import styles from "./forms.module.css";

function toTime(value?: string | null): Time | null {
  if (!value) return null;
  try {
    return parseTime(value);
  } catch {
    return null;
  }
}

/** `HH:MM` time input backed by React Aria TimeField. */
export function TimeField({
  label,
  value,
  onChange,
  isDisabled,
  className = "",
}: {
  label: string;
  value?: string | null;
  onChange?: (value: string | null) => void;
  isDisabled?: boolean;
  className?: string;
}) {
  return (
    <AriaTimeField
      value={toTime(value)}
      onChange={(next) => onChange?.(next ? next.toString().slice(0, 5) : null)}
      isDisabled={isDisabled}
      hourCycle={24}
      granularity="minute"
      className={`${styles.numberField} ${className}`}
    >
      <Label className={styles.label}>{label}</Label>
      <DateInput className={styles.dateInput}>
        {(segment) => (
          <DateSegment segment={segment} className={styles.dateSegment} />
        )}
      </DateInput>
    </AriaTimeField>
  );
}
