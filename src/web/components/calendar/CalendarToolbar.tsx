import { useTranslation } from "react-i18next";
import type { CalendarDomain } from "@shared/upcoming";
import type { CalendarSourceId, CalendarView } from "@shared/calendar";
import { CALENDAR_DOMAINS, CALENDAR_SOURCES } from "@shared/calendar";
import { Button } from "../primitives";
import { SegmentedControl, ToggleChip } from "../ui";
import { Icon } from "../icons/Icon";
import { UiBackIcon, UiForwardIcon } from "../icons/ui-icons";
import { formatDayHeader, monthLabel } from "../../lib/dates";
import { domainLabel } from "./calendar-display";
import styles from "./calendar.module.css";

const FILTER_DOMAINS = CALENDAR_DOMAINS.filter((domain) => domain !== "ttrpg");

export function CalendarToolbar({
  view,
  onViewChange,
  month,
  anchorDay,
  onShiftPeriod,
  onToday,
  domains,
  onToggleDomain,
  onClearDomains,
  sources,
  onToggleSource,
  onClearSources,
  onAddPersonalEvent,
}: {
  view: CalendarView;
  onViewChange: (view: CalendarView) => void;
  month: string;
  anchorDay: string;
  onShiftPeriod: (delta: number) => void;
  onToday: () => void;
  domains: CalendarDomain[];
  onToggleDomain: (domain: CalendarDomain) => void;
  onClearDomains: () => void;
  sources: CalendarSourceId[];
  onToggleSource: (source: CalendarSourceId) => void;
  onClearSources: () => void;
  onAddPersonalEvent: () => void;
}) {
  const { t } = useTranslation("calendar");
  const allDomains = domains.length === 0;
  const allSources = sources.length === 0;

  const centerTitle =
    view === "month"
      ? monthLabel(month)
      : view === "day"
        ? formatDayHeader(anchorDay)
        : view === "week"
          ? `Week of ${formatDayHeader(anchorDay)}`
          : t("title");

  return (
    <div className={styles.toolbar}>
      <div className={styles.toolbarRow}>
        <SegmentedControl
          name="calendar-view"
          value={view}
          aria-label={t("viewLabel")}
          options={[
            { value: "agenda", label: t("viewAgenda") },
            { value: "month", label: t("viewMonth") },
            { value: "week", label: t("viewWeek") },
            { value: "day", label: t("viewDay") },
          ]}
          onChange={onViewChange}
        />
        <div className={styles.toolbarCenter}>{centerTitle}</div>
        <div className={styles.toolbarNav}>
          {view !== "agenda" && (
            <>
              <Button
                type="button"
                variant="default"
                size="sm"
                aria-label={t("prevPeriod")}
                onClick={() => onShiftPeriod(-1)}
              >
                <Icon icon={UiBackIcon} size="sm" />
              </Button>
              <Button
                type="button"
                variant="default"
                size="sm"
                onClick={onToday}
              >
                {t("today")}
              </Button>
              <Button
                type="button"
                variant="default"
                size="sm"
                aria-label={t("nextPeriod")}
                onClick={() => onShiftPeriod(1)}
              >
                <Icon icon={UiForwardIcon} size="sm" />
              </Button>
            </>
          )}
          <Button type="button" size="sm" onClick={onAddPersonalEvent}>
            + Add event
          </Button>
        </div>
      </div>

      <div className={styles.filters}>
        <div className={styles.filterGroup}>
          <span className={styles.filterLabel}>{t("allMediaLabel")}</span>
          <ToggleChip isSelected={allDomains} onChange={() => onClearDomains()}>
            {t("allMedia")}
          </ToggleChip>
          {FILTER_DOMAINS.map((domain) => (
            <ToggleChip
              key={domain}
              isSelected={domains.includes(domain)}
              onChange={() => onToggleDomain(domain)}
            >
              {domainLabel(t, domain)}
            </ToggleChip>
          ))}
        </div>
        <div className={styles.filterGroup}>
          <span className={styles.filterLabel}>{t("myCalendarLabel")}</span>
          <ToggleChip isSelected={allSources} onChange={() => onClearSources()}>
            {t("myCalendar")}
          </ToggleChip>
          {CALENDAR_SOURCES.map((source) => (
            <ToggleChip
              key={source}
              isSelected={sources.includes(source)}
              onChange={() => onToggleSource(source)}
            >
              {t(`source_${source}`)}
            </ToggleChip>
          ))}
        </div>
      </div>
    </div>
  );
}
