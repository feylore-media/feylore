import { parseDate, type CalendarDate } from "@internationalized/date";
import {
  Button as AriaButton,
  Calendar as AriaCalendar,
  CalendarCell,
  CalendarGrid,
  CalendarGridBody,
  CalendarGridHeader,
  CalendarHeaderCell,
  DateInput,
  DatePicker as AriaDatePicker,
  DateSegment,
  Dialog as AriaDialog,
  Group,
  Heading,
  Label,
  Popover as AriaPopover,
} from "react-aria-components";
import { Icon } from "../icons/Icon";
import { UiBackIcon, UiCalendarIcon, UiForwardIcon } from "../icons/ui-icons";
import styles from "./forms.module.css";

function toCalendarDate(value?: string | null): CalendarDate | null {
  if (!value) return null;
  try {
    return parseDate(value);
  } catch {
    return null;
  }
}

/** Accessible ISO `YYYY-MM-DD` DatePicker backed by React Aria. */
export function DatePicker({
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
    <AriaDatePicker
      value={toCalendarDate(value)}
      onChange={(next) => onChange?.(next ? next.toString() : null)}
      isDisabled={isDisabled}
      granularity="day"
      className={`${styles.numberField} ${className}`}
    >
      <Label className={styles.label}>{label}</Label>
      <Group className={styles.datePickerGroup}>
        <DateInput className={styles.dateInput}>
          {(segment) => (
            <DateSegment segment={segment} className={styles.dateSegment} />
          )}
        </DateInput>
        <AriaButton className={styles.datePickerTrigger}>
          <Icon icon={UiCalendarIcon} size="sm" />
        </AriaButton>
      </Group>
      <AriaPopover className={styles.datePickerPopover}>
        <AriaDialog>
          <AriaCalendar className={styles.miniCalendar}>
            <header className={styles.miniCalendarHeader}>
              <AriaButton slot="previous" className={styles.miniCalendarNav}>
                <Icon icon={UiBackIcon} size="sm" />
              </AriaButton>
              <Heading className={styles.miniCalendarHeading} />
              <AriaButton slot="next" className={styles.miniCalendarNav}>
                <Icon icon={UiForwardIcon} size="sm" />
              </AriaButton>
            </header>
            <CalendarGrid className={styles.miniCalendarGrid}>
              <CalendarGridHeader>
                {(day) => (
                  <CalendarHeaderCell className={styles.miniCalendarWeekday}>
                    {day}
                  </CalendarHeaderCell>
                )}
              </CalendarGridHeader>
              <CalendarGridBody>
                {(date) => (
                  <CalendarCell
                    date={date}
                    className={styles.miniCalendarCell}
                  />
                )}
              </CalendarGridBody>
            </CalendarGrid>
          </AriaCalendar>
        </AriaDialog>
      </AriaPopover>
    </AriaDatePicker>
  );
}
