import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import type { UpcomingEvent } from "@shared/upcoming";
import { eventDay } from "@shared/upcoming";
import { localTimeKey } from "@shared/timezone";
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "../ui/Dialog";
import { Icon } from "../icons/Icon";
import { CalendarCover } from "./CalendarCover";
import { EventPreviewHoverCard } from "./EventPreviewHoverCard";
import { domainLabel, kindLabel, monthCells } from "./calendar-display";
import {
  domainIcon,
  eventCategoryTone,
  eventPriority,
  sortEventsByPriority,
} from "./calendar-presentation";
import { formatDayCell, formatDayHeader, todayIso } from "../../lib/dates";
import styles from "./calendar.module.css";

const WEEKDAYS = [0, 1, 2, 3, 4, 5, 6];
const MAX_CELL_ROWS = 3;

export function MonthView({
  month,
  events,
  timeZone = "UTC",
  onSelectEvent,
}: {
  month: string;
  events: UpcomingEvent[];
  timeZone?: string;
  onSelectEvent?: (event: UpcomingEvent) => void;
}) {
  const { t } = useTranslation("calendar");

  const { byDay, partialInMonth } = useMemo(() => {
    const map = new Map<string, UpcomingEvent[]>();
    const partial: UpcomingEvent[] = [];
    for (const event of events) {
      const day = eventDay(event, timeZone);
      if (!day) {
        if (event.releaseBucket === month) partial.push(event);
        continue;
      }
      const list = map.get(day) ?? [];
      list.push(event);
      map.set(day, list);
    }
    for (const [k, list] of map.entries()) {
      map.set(k, sortEventsByPriority(list));
    }
    return { byDay: map, partialInMonth: partial };
  }, [events, month, timeZone]);

  const cells = monthCells(month);
  const today = todayIso();
  const [modalDay, setModalDay] = useState<string | null>(null);
  const [mobileDay, setMobileDay] = useState<string>(() =>
    today.startsWith(month) ? today : `${month}-01`,
  );

  const modalEvents = modalDay ? (byDay.get(modalDay) ?? []) : [];
  const mobileEvents = byDay.get(mobileDay) ?? [];

  const weekdays = WEEKDAYS.map((weekday) =>
    new Date(Date.UTC(2026, 0, 4 + weekday)).toLocaleDateString(undefined, {
      weekday: "short",
      timeZone: "UTC",
    }),
  );

  return (
    <div aria-label={`${t("monthTitle")} ${month}`}>
      <div className={styles.monthGrid}>
        {weekdays.map((label) => (
          <div key={label} className={styles.weekdayHeader}>
            {label}
          </div>
        ))}
        {cells.map((day, index) => {
          if (day === null) {
            return <div key={`blank-${index}`} className={styles.monthCell} />;
          }
          const dayEvents = byDay.get(day) ?? [];
          const lowPriorityReleases = dayEvents.filter(
            (ev) => eventPriority(ev) >= 6,
          );
          const collapseReleases =
            dayEvents.length > MAX_CELL_ROWS && lowPriorityReleases.length >= 2;
          const visibleLimit = collapseReleases
            ? MAX_CELL_ROWS - 1
            : MAX_CELL_ROWS;
          const visible = dayEvents.slice(0, visibleLimit);
          const overflow = dayEvents.length - visible.length;
          const isMobileSelected = day === mobileDay;

          return (
            <div
              key={day}
              className={`${styles.monthCell} ${
                day === today ? styles.monthCellToday : ""
              } ${isMobileSelected ? styles.monthCellSelected : ""}`}
            >
              <button
                type="button"
                className={styles.cellDateButton}
                onClick={() => setMobileDay(day)}
                aria-label={formatDayHeader(day)}
              >
                <span className={styles.cellDate}>
                  <span>{formatDayCell(day)}</span>
                  {dayEvents.length > 0 && (
                    <span className={styles.dayCount}>{dayEvents.length}</span>
                  )}
                </span>
              </button>

              {/* Desktop compact event rows */}
              <div className={styles.cellEventList}>
                {visible.map((event) => {
                  const tone = eventCategoryTone(event);
                  const timeStr =
                    event.datePrecision === "timestamp" && event.startsAt
                      ? localTimeKey(new Date(event.startsAt), timeZone)
                      : null;
                  return (
                    <EventPreviewHoverCard key={event.id} event={event}>
                      <button
                        type="button"
                        className={styles.monthEventRow}
                        data-tone={tone}
                        onClick={() => onSelectEvent?.(event)}
                        title={`${kindLabel(t, event.kind)} · ${event.title ?? event.label}`}
                      >
                        <Icon
                          icon={domainIcon(event.domain)}
                          size={14}
                          className={styles.monthEventIcon}
                        />
                        <span className={styles.monthEventText}>
                          {timeStr ? `${timeStr} ` : ""}
                          {event.title ?? event.label}
                        </span>
                      </button>
                    </EventPreviewHoverCard>
                  );
                })}
                {overflow > 0 && (
                  <button
                    type="button"
                    className={styles.moreLink}
                    onClick={() => setModalDay(day)}
                  >
                    {collapseReleases
                      ? `+${overflow} more`
                      : `+${overflow} more`}
                  </button>
                )}
              </div>

              {/* Mobile compact category dots */}
              {dayEvents.length > 0 && (
                <div className={styles.cellDots} aria-hidden>
                  {dayEvents.slice(0, 4).map((ev) => (
                    <span
                      key={ev.id}
                      className={styles.cellDot}
                      data-tone={eventCategoryTone(ev)}
                    />
                  ))}
                </div>
              )}
            </div>
          );
        })}
      </div>

      {/* Mobile selected-day agenda */}
      <section
        className={styles.mobileDayAgenda}
        aria-label={`Agenda for ${formatDayHeader(mobileDay)}`}
      >
        <div className={styles.sectionHeader}>
          <h2 className={styles.sectionTitle}>{formatDayHeader(mobileDay)}</h2>
          <span className={styles.sectionTag}>
            {mobileEvents.length}{" "}
            {mobileEvents.length === 1 ? "event" : "events"}
          </span>
        </div>
        {mobileEvents.length === 0 ? (
          <p className={styles.pageSubtitle}>{t("emptyTitle")}</p>
        ) : (
          <ul className={styles.events}>
            {mobileEvents.map((ev) => (
              <li key={ev.id}>
                <button
                  type="button"
                  className={styles.eventRowButton}
                  onClick={() => onSelectEvent?.(ev)}
                >
                  <span
                    className={styles.eventToneBadge}
                    data-tone={eventCategoryTone(ev)}
                  >
                    <Icon icon={domainIcon(ev.domain)} size="sm" />
                  </span>
                  <div className={styles.eventBody}>
                    <span className={styles.eventKind}>
                      {kindLabel(t, ev.kind)} · {domainLabel(t, ev.domain)}
                    </span>
                    <p className={styles.eventTitle}>{ev.title ?? ev.label}</p>
                  </div>
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>

      {partialInMonth.length > 0 && (
        <section className={styles.partialFooter}>
          <div className={styles.sectionHeader}>
            <h3 className={styles.sectionTitle}>{t("emptyPartialTitle")}</h3>
            <span className={styles.sectionTag}>{t("tentative")}</span>
          </div>
          <ul className={styles.events}>
            {partialInMonth.map((event) => (
              <li key={event.id} className={styles.eventRow}>
                <CalendarCover
                  artworkFileId={event.artworkFileId}
                  title={event.title ?? event.label}
                  size="list"
                />
                <div className={styles.eventBody}>
                  <span className={styles.eventKind}>
                    {domainLabel(t, event.domain)}
                  </span>
                  {onSelectEvent ? (
                    <button
                      type="button"
                      className={styles.eventTitleButton}
                      onClick={() => onSelectEvent(event)}
                    >
                      {event.title ?? event.label}
                    </button>
                  ) : (
                    <span className={styles.eventTitle}>
                      {event.title ?? event.label}
                    </span>
                  )}
                </div>
              </li>
            ))}
          </ul>
        </section>
      )}

      <Dialog
        open={modalDay !== null}
        onOpenChange={(open) => {
          if (!open) setModalDay(null);
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {modalDay ? formatDayHeader(modalDay) : ""}
            </DialogTitle>
          </DialogHeader>
          <DialogBody>
            <ul className={styles.events}>
              {modalEvents.map((event) => (
                <li key={event.id}>
                  <button
                    type="button"
                    className={styles.eventRowButton}
                    onClick={() => {
                      setModalDay(null);
                      onSelectEvent?.(event);
                    }}
                  >
                    <CalendarCover
                      artworkFileId={event.artworkFileId}
                      title={event.title ?? event.label}
                      size="list"
                    />
                    <div className={styles.eventBody}>
                      <div className={styles.eventTop}>
                        <span
                          className={styles.eventToneBadge}
                          data-tone={eventCategoryTone(event)}
                        >
                          <Icon icon={domainIcon(event.domain)} size={14} />
                        </span>
                        <span className={styles.eventKind}>
                          {kindLabel(t, event.kind)} ·{" "}
                          {domainLabel(t, event.domain)}
                        </span>
                      </div>
                      <p className={styles.eventTitle}>
                        {event.title ?? event.label}
                      </p>
                    </div>
                  </button>
                </li>
              ))}
            </ul>
          </DialogBody>
        </DialogContent>
      </Dialog>
    </div>
  );
}
