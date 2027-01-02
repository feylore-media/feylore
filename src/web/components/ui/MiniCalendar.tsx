import { parseDate, type CalendarDate } from "@internationalized/date";
import {
  Button as AriaButton,
  Calendar as AriaCalendar,
  CalendarCell,
  CalendarGrid,
  CalendarGridBody,
  CalendarGridHeader,
  CalendarHeaderCell,
  Heading,
} from "react-aria-components";
import { Icon } from "../icons/Icon";
import { UiBackIcon, UiForwardIcon } from "../icons/ui-icons";
import styles from "./forms.module.css";

function toCalendarDate(value?: string | null): CalendarDate | null {
  if (!value) return null;
  try {
    return parseDate(value);
  } catch {
    return null;
  }
}

/** Compact accessible month calendar backed by React Aria Calendar. */
export function MiniCalendar({
  value,
  onChange,
  ariaLabel = "Calendar",
  className = "",
}: {
  value?: string | null;
  onChange?: (value: string) => void;
  ariaLabel?: string;
  className?: string;
}) {
  return (
    <AriaCalendar
      aria-label={ariaLabel}
      value={toCalendarDate(value)}
      onChange={(next) => onChange?.(next.toString())}
      className={`${styles.miniCalendar} ${className}`}
    >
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
            <CalendarCell date={date} className={styles.miniCalendarCell} />
          )}
        </CalendarGridBody>
      </CalendarGrid>
    </AriaCalendar>
  );
}
