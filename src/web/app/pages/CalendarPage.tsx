import { useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "react-router";
import { useTranslation } from "react-i18next";
import type { CalendarDomain, UpcomingEvent } from "@shared/upcoming";
import type { CalendarSourceId, CalendarView } from "@shared/calendar";
import { CALENDAR_DOMAINS, CALENDAR_SOURCES } from "@shared/calendar";
import {
  defaultCalendarWindow,
  useCalendarEvents,
  useCalendarPreferences,
} from "../../hooks/calendar/useCalendar";
import { CalendarSubNav } from "../../components/calendar/CalendarSubNav";
import { CalendarToolbar } from "../../components/calendar/CalendarToolbar";
import { AgendaView } from "../../components/calendar/AgendaView";
import { MonthView } from "../../components/calendar/MonthView";
import { WeekView } from "../../components/calendar/WeekView";
import { DayView } from "../../components/calendar/DayView";
import { PersonalEventDialog } from "../../components/calendar/PersonalEventDialog";
import { EventDetailDialog } from "../../components/calendar/EventDetailDialog";
import { LoadingState, ErrorState } from "../../components/states";
import {
  addDays,
  currentMonthKey,
  shiftMonth,
  todayIso,
} from "../../lib/dates";
import styles from "../../components/calendar/calendar.module.css";

const VIEWS: CalendarView[] = ["agenda", "month", "week", "day"];

function splitList(
  raw: string | null,
  allowed: readonly string[],
): string[] | null {
  if (raw === null) return null;
  if (raw.trim() === "") return [];
  return raw
    .split(",")
    .map((value) => value.trim())
    .filter((value) => allowed.includes(value));
}

function monthEnd(month: string): string {
  const [year, monthIndex] = month.split("-").map(Number);
  const lastDay = new Date(Date.UTC(year, monthIndex, 0)).getUTCDate();
  return `${month}-${String(lastDay).padStart(2, "0")}`;
}

function weekWindow(anchorDay: string): { from: string; to: string } {
  const [y, m, d] = anchorDay.split("-").map(Number);
  const dow = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
  const from = addDays(anchorDay, -dow);
  return { from, to: addDays(from, 6) };
}

export function CalendarPage() {
  const { t } = useTranslation("calendar");
  const [searchParams, setSearchParams] = useSearchParams();
  const { prefs, ready, update } = useCalendarPreferences();

  const [view, setView] = useState<CalendarView>("agenda");
  const [month, setMonth] = useState(() => currentMonthKey());
  const [anchorDay, setAnchorDay] = useState(() => todayIso());
  const [domains, setDomains] = useState<CalendarDomain[]>([]);
  const [sources, setSources] = useState<CalendarSourceId[]>([]);
  const [personalOpen, setPersonalOpen] = useState(false);
  const [selectedEvent, setSelectedEvent] = useState<UpcomingEvent | null>(
    null,
  );
  const appliedPrefs = useRef(false);

  useEffect(() => {
    if (!ready || !prefs || appliedPrefs.current) return;
    appliedPrefs.current = true;
    const urlView = searchParams.get("view");
    const urlMonth = searchParams.get("month");
    const urlDay = searchParams.get("day");
    const urlMedia = searchParams.get("media");
    const urlSources = searchParams.get("sources");
    setView(
      urlView && VIEWS.includes(urlView as CalendarView)
        ? (urlView as CalendarView)
        : prefs.view,
    );
    setMonth(
      urlMonth && /^\d{4}-\d{2}$/.test(urlMonth) ? urlMonth : currentMonthKey(),
    );
    if (urlDay && /^\d{4}-\d{2}-\d{2}$/.test(urlDay)) {
      setAnchorDay(urlDay);
    }
    const media = splitList(urlMedia, CALENDAR_DOMAINS) as
      CalendarDomain[] | null;
    const sourceList = splitList(urlSources, CALENDAR_SOURCES) as
      CalendarSourceId[] | null;
    setDomains(media ?? prefs.domains);
    setSources(sourceList ?? prefs.sources);
  }, [ready, prefs, searchParams]);

  const { loading, error, events, reload } = useCalendarEvents(
    useMemo(() => {
      const window =
        view === "month"
          ? { from: `${month}-01`, to: monthEnd(month) }
          : view === "week"
            ? weekWindow(anchorDay)
            : view === "day"
              ? { from: anchorDay, to: anchorDay }
              : defaultCalendarWindow();
      return {
        from: window.from,
        to: window.to,
        domains: domains.length ? domains : null,
        sources: sources.length ? sources : null,
      };
    }, [view, month, anchorDay, domains, sources]),
    ready,
  );

  const viewerTz = useMemo(
    () =>
      events.find((e) => e.timezone)?.timezone ??
      Intl.DateTimeFormat().resolvedOptions().timeZone ??
      "UTC",
    [events],
  );

  function commit(next: {
    view?: CalendarView;
    month?: string;
    day?: string;
    domains?: CalendarDomain[];
    sources?: CalendarSourceId[];
  }) {
    const params = new URLSearchParams(searchParams);
    if (next.view) params.set("view", next.view);
    if (next.month) params.set("month", next.month);
    if (next.day) params.set("day", next.day);
    if (next.domains !== undefined) {
      params.set("media", next.domains.join(","));
    }
    if (next.sources !== undefined) {
      params.set("sources", next.sources.join(","));
    }
    setSearchParams(params, { replace: true });
  }

  function toggleDomain(domain: CalendarDomain) {
    const next = domains.includes(domain)
      ? domains.filter((item) => item !== domain)
      : [...domains, domain];
    setDomains(next);
    commit({ domains: next });
    update({ domains: next });
  }

  function toggleSource(source: CalendarSourceId) {
    const next = sources.includes(source)
      ? sources.filter((item) => item !== source)
      : [...sources, source];
    setSources(next);
    commit({ sources: next });
    update({ sources: next });
  }

  function clearFilters() {
    setDomains([]);
    setSources([]);
    commit({ domains: [], sources: [] });
    update({ domains: [], sources: [] });
  }

  function resetFilters() {
    setDomains([]);
    setSources([]);
    commit({ domains: [], sources: [] });
    update({ domains: [], sources: [] });
  }

  function changeView(next: CalendarView) {
    setView(next);
    commit({ view: next });
    update({ view: next });
  }

  function shiftPeriod(delta: number) {
    if (view === "month") {
      const next = shiftMonth(month, delta);
      setMonth(next);
      commit({ month: next });
    } else if (view === "week") {
      const next = addDays(anchorDay, delta * 7);
      setAnchorDay(next);
      commit({ day: next });
    } else if (view === "day") {
      const next = addDays(anchorDay, delta);
      setAnchorDay(next);
      commit({ day: next });
    }
  }

  function goToday() {
    const nextMonth = currentMonthKey();
    const nextDay = todayIso();
    setMonth(nextMonth);
    setAnchorDay(nextDay);
    commit({ month: nextMonth, day: nextDay });
  }

  if (!ready) return <LoadingState />;

  return (
    <div className={styles.page}>
      <div className={styles.pageHeader}>
        <h1 className={styles.pageTitle}>{t("title")}</h1>
        <p className={styles.pageSubtitle}>{t("subtitle")}</p>
      </div>

      <CalendarSubNav />

      <CalendarToolbar
        view={view}
        onViewChange={changeView}
        month={month}
        anchorDay={anchorDay}
        onShiftPeriod={shiftPeriod}
        onToday={goToday}
        domains={domains}
        onToggleDomain={toggleDomain}
        sources={sources}
        onToggleSource={toggleSource}
        onClearFilters={clearFilters}
        onResetFilters={resetFilters}
        onAddPersonalEvent={() => setPersonalOpen(true)}
      />

      {error && (
        <ErrorState message={t("networkError")} onRetry={() => void reload()} />
      )}

      {view === "month" ? (
        <MonthView
          month={month}
          events={events}
          timeZone={viewerTz}
          onSelectEvent={setSelectedEvent}
        />
      ) : view === "week" ? (
        <WeekView
          anchorDay={anchorDay}
          events={events}
          timeZone={viewerTz}
          onSelectEvent={setSelectedEvent}
        />
      ) : view === "day" ? (
        <DayView
          day={anchorDay}
          events={events}
          timeZone={viewerTz}
          onSelectEvent={setSelectedEvent}
        />
      ) : (
        <AgendaView
          events={events}
          loading={loading}
          timeZone={viewerTz}
          onSelectEvent={setSelectedEvent}
        />
      )}

      <PersonalEventDialog
        open={personalOpen}
        onOpenChange={setPersonalOpen}
        defaultDate={anchorDay}
        timeZone={viewerTz}
        onSaved={() => void reload()}
      />

      <EventDetailDialog
        event={selectedEvent}
        open={selectedEvent !== null}
        onOpenChange={(open) => {
          if (!open) setSelectedEvent(null);
        }}
        timeZone={viewerTz}
        onUpdated={() => void reload()}
      />
    </div>
  );
}
