import { useMemo, useState } from "react";
import { Link } from "react-router";
import { useTranslation } from "react-i18next";
import type { UpcomingEvent } from "@shared/upcoming";
import { eventDay } from "@shared/upcoming";
import { Dialog, DialogBody, DialogContent } from "../ui/Dialog";
import { CalendarCover } from "./CalendarCover";
import { EventPreviewHoverCard } from "./EventPreviewHoverCard";
import { domainLabel, kindLabel, monthCells } from "./calendar-display";
import { formatDayCell, formatDayHeader, todayIso } from "../../lib/dates";
import styles from "./calendar.module.css";

const WEEKDAYS = [0, 1, 2, 3, 4, 5, 6];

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
    return { byDay: map, partialInMonth: partial };
  }, [events, month, timeZone]);

  const cells = monthCells(month);
  const [selectedDay, setSelectedDay] = useState<string | null>(null);
  const selectedEvents = selectedDay ? (byDay.get(selectedDay) ?? []) : [];
  const today = todayIso();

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
          const visible = dayEvents.slice(0, 2);
          const overflow = dayEvents.length - visible.length;
          return (
            <div
              key={day}
              className={`${styles.monthCell} ${
                day === today ? styles.monthCellToday : ""
              }`}
            >
              <div className={styles.cellDate}>
                <span>{formatDayCell(day)}</span>
                {dayEvents.length > 3 && (
                  <span className={styles.dayCount}>{dayEvents.length}</span>
                )}
              </div>
              <div className={styles.cellCovers}>
                {visible.map((event) => (
                  <EventPreviewHoverCard key={event.id} event={event}>
                    <button
                      type="button"
                      className={styles.cellCoverButton}
                      onClick={() => onSelectEvent?.(event)}
                      aria-label={event.title ?? event.label}
                    >
                      <CalendarCover
                        artworkFileId={event.artworkFileId}
                        title={event.title ?? event.label}
                        size="cell"
                      />
                    </button>
                  </EventPreviewHoverCard>
                ))}
                {overflow > 0 && (
                  <button
                    type="button"
                    className={styles.moreLink}
                    onClick={() => setSelectedDay(day)}
                  >
                    +{overflow}
                  </button>
                )}
              </div>
            </div>
          );
        })}
      </div>

      {partialInMonth.length > 0 && (
        <section className={styles.partialFooter}>
          <div className={styles.sectionHeader}>
            <h3 className={styles.sectionTitle}>{t("emptyPartialTitle")}</h3>
            <span className={styles.sectionTag}>{t("tentative")}</span>
          </div>
          <p className={styles.pageSubtitle}>{t("emptyPartialDetail")}</p>
          <ul className={styles.events}>
            {partialInMonth.map((ev) => (
              <li key={ev.id} className={styles.eventRow}>
                <CalendarCover
                  artworkFileId={ev.artworkFileId}
                  title={ev.title ?? ev.label}
                  size="list"
                />
                <div className={styles.eventBody}>
                  <span className={styles.eventKind}>
                    {kindLabel(t, ev.kind)} · {domainLabel(t, ev.domain)}
                  </span>
                  <Link to={ev.href} className={styles.eventTitle}>
                    {ev.title ?? ev.label}
                  </Link>
                </div>
              </li>
            ))}
          </ul>
        </section>
      )}

      <Dialog
        open={selectedDay !== null}
        onOpenChange={(open) => {
          if (!open) setSelectedDay(null);
        }}
      >
        <DialogContent size="wide" aria-label={t("inDaySheet")}>
          <DialogBody>
            {selectedDay && (
              <DaySheet day={selectedDay} events={selectedEvents} />
            )}
          </DialogBody>
        </DialogContent>
      </Dialog>
    </div>
  );
}

function DaySheet({ day, events }: { day: string; events: UpcomingEvent[] }) {
  const { t } = useTranslation("calendar");
  return (
    <div>
      <h3 className={styles.sectionTitle}>{formatDayHeader(day)}</h3>
      {events.length === 0 && <p>{t("emptyDetail")}</p>}
      <ul className={styles.events}>
        {events.map((event) => (
          <li key={event.id} className={styles.eventRow}>
            <CalendarCover
              artworkFileId={event.artworkFileId}
              title={event.title ?? event.label}
              size="list"
            />
            <div className={styles.eventBody}>
              <p className={styles.eventKind}>
                {kindLabel(t, event.kind)}
                <span aria-hidden> · </span>
                {domainLabel(t, event.domain)}
              </p>
              <Link to={event.href} className={styles.eventTitle}>
                {event.title ?? event.label}
              </Link>
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}
