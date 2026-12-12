import { parseDate, type CalendarDate } from "@internationalized/date";
import {
  DateField as AriaDateField,
  DateInput,
  DateSegment,
  Label,
} from "react-aria-components";
import styles from "./forms.module.css";

function toCalendarDate(value?: string): CalendarDate | null {
  if (!value) return null;
  try {
    return parseDate(value);
  } catch {
    return null;
  }
}

/** ISO `YYYY-MM-DD` date field backed by React Aria. */
export function DateField({
  label,
  value,
  onChange,
  isDisabled,
  className = "",
}: {
  label: string;
  value?: string;
  onChange?: (value: string | null) => void;
  isDisabled?: boolean;
  className?: string;
}) {
  return (
    <AriaDateField
      value={toCalendarDate(value)}
      onChange={(next) => onChange?.(next ? next.toString() : null)}
      isDisabled={isDisabled}
      className={`${styles.numberField} ${className}`}
      granularity="day"
    >
      <Label className={styles.label}>{label}</Label>
      <DateInput className={styles.dateInput}>
        {(segment) => (
          <DateSegment segment={segment} className={styles.dateSegment} />
        )}
      </DateInput>
    </AriaDateField>
  );
}
