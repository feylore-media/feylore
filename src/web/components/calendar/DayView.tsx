import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import { eventDay, type UpcomingEvent } from "@shared/upcoming";
import { localTimeKey } from "@shared/timezone";
import { formatDayHeader } from "../../lib/dates";
import { EmptyState } from "../states";
import { CalendarCover } from "./CalendarCover";
import { domainLabel, kindLabel, reasonLabels } from "./calendar-display";
import styles from "./calendar.module.css";

export function DayView({
  day,
  events,
  timeZone = "UTC",
  onSelectEvent,
}: {
  day: string;
  events: UpcomingEvent[];
  timeZone?: string;
  onSelectEvent: (event: UpcomingEvent) => void;
}) {
  const { t } = useTranslation("calendar");

  const { allDayEvents, timedEvents } = useMemo(() => {
    const allDay: UpcomingEvent[] = [];
    const timed: UpcomingEvent[] = [];
    for (const ev of events) {
      if (eventDay(ev, timeZone) !== day) continue;
      if (ev.datePrecision === "timestamp" && ev.startsAt) {
        timed.push(ev);
      } else {
        allDay.push(ev);
      }
    }
    timed.sort((a, b) => (a.startsAt ?? "").localeCompare(b.startsAt ?? ""));
    return { allDayEvents: allDay, timedEvents: timed };
  }, [events, day, timeZone]);

  return (
    <div className={styles.dayView}>
      <h2 className={styles.sectionTitle}>{formatDayHeader(day)}</h2>
      {allDayEvents.length === 0 && timedEvents.length === 0 && (
        <EmptyState
          ns="calendar"
          titleKey="emptyTitle"
          detailKey="emptyDetail"
        />
      )}

      {allDayEvents.length > 0 && (
        <section className={styles.section}>
          <h3 className={styles.daySubheading}>Releases & All-day</h3>
          <ul className={styles.events}>
            {allDayEvents.map((ev) => (
              <li key={ev.id}>
                <button
                  type="button"
                  className={styles.eventRowButton}
                  onClick={() => onSelectEvent(ev)}
                >
                  <CalendarCover
                    artworkFileId={ev.artworkFileId}
                    title={ev.title ?? ev.label}
                    size="list"
                  />
                  <div className={styles.eventBody}>
                    <div className={styles.eventTop}>
                      <span className={styles.eventKind}>
                        {kindLabel(t, ev.kind)} · {domainLabel(t, ev.domain)}
                      </span>
                      {reasonLabels(t, ev.reasons).map((r) => (
                        <span key={r} className={styles.reasonTag}>
                          {r}
                        </span>
                      ))}
                    </div>
                    <p className={styles.eventTitle}>{ev.title ?? ev.label}</p>
                  </div>
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}

      {timedEvents.length > 0 && (
        <section className={styles.section}>
          <h3 className={styles.daySubheading}>Scheduled</h3>
          <ul className={styles.events}>
            {timedEvents.map((ev) => (
              <li key={ev.id}>
                <button
                  type="button"
                  className={styles.eventRowButton}
                  onClick={() => onSelectEvent(ev)}
                >
                  <span className={styles.dayTimeCol}>
                    {ev.startsAt
                      ? localTimeKey(new Date(ev.startsAt), timeZone)
                      : ""}
                  </span>
                  <CalendarCover
                    artworkFileId={ev.artworkFileId}
                    title={ev.title ?? ev.label}
                    size="list"
                  />
                  <div className={styles.eventBody}>
                    <div className={styles.eventTop}>
                      <span className={styles.eventKind}>
                        {kindLabel(t, ev.kind)} · {domainLabel(t, ev.domain)}
                      </span>
                    </div>
                    <p className={styles.eventTitle}>{ev.title ?? ev.label}</p>
                  </div>
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
