import { useTranslation } from "react-i18next";
import type { CalendarDomain } from "@shared/upcoming";
import type { CalendarSourceId, CalendarView } from "@shared/calendar";
import { CALENDAR_SOURCES } from "@shared/calendar";
import { Button } from "../primitives";
import { Badge, Popover, SegmentedControl, ToggleChip } from "../ui";
import { Icon } from "../icons/Icon";
import { UiBackIcon, UiFilterIcon, UiForwardIcon } from "../icons/ui-icons";
import { formatDayHeader, monthLabel } from "../../lib/dates";
import { domainLabel } from "./calendar-display";
import {
  CALENDAR_ACTIVITY_DOMAINS,
  CALENDAR_MEDIA_DOMAINS,
  domainIcon,
} from "./calendar-presentation";
import styles from "./calendar.module.css";

export function CalendarToolbar({
  view,
  onViewChange,
  month,
  anchorDay,
  onShiftPeriod,
  onToday,
  domains,
  onToggleDomain,
  sources,
  onToggleSource,
  onClearFilters,
  onResetFilters,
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
  sources: CalendarSourceId[];
  onToggleSource: (source: CalendarSourceId) => void;
  onClearFilters: () => void;
  onResetFilters: () => void;
  onAddPersonalEvent: () => void;
}) {
  const { t } = useTranslation("calendar");
  const activeFilterCount = domains.length + sources.length;

  const centerTitle =
    view === "month"
      ? monthLabel(month)
      : view === "day"
        ? formatDayHeader(anchorDay)
        : view === "week"
          ? `Week of ${formatDayHeader(anchorDay)}`
          : null;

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
        {centerTitle && (
          <div className={styles.toolbarCenter}>{centerTitle}</div>
        )}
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

          <Popover
            ariaLabel="Calendar filters"
            className={styles.filterPopover}
            trigger={
              <span className={styles.filterTriggerContent}>
                <Icon icon={UiFilterIcon} size="sm" />
                <span>Filters</span>
                {activeFilterCount > 0 && (
                  <Badge variant="solid">{activeFilterCount}</Badge>
                )}
              </span>
            }
          >
            <div className={styles.filterPanel}>
              <div className={styles.filterPanelHeader}>
                <span className={styles.filterPanelTitle}>Filters</span>
                <div className={styles.filterPanelActions}>
                  <button
                    type="button"
                    className={styles.moreLink}
                    onClick={onClearFilters}
                  >
                    Clear
                  </button>
                  <button
                    type="button"
                    className={styles.moreLink}
                    onClick={onResetFilters}
                  >
                    Reset
                  </button>
                </div>
              </div>

              <div className={styles.filterSection}>
                <span className={styles.filterLabel}>Activities</span>
                <div className={styles.filterChipList}>
                  {CALENDAR_ACTIVITY_DOMAINS.map((domain) => {
                    const label = domainLabel(t, domain);
                    return (
                      <ToggleChip
                        key={domain}
                        isSelected={domains.includes(domain)}
                        onChange={() => onToggleDomain(domain)}
                        aria-label={label}
                      >
                        <Icon icon={domainIcon(domain)} size="sm" />
                        <span>{label}</span>
                      </ToggleChip>
                    );
                  })}
                </div>
              </div>

              <div className={styles.filterSection}>
                <span className={styles.filterLabel}>Media Domains</span>
                <div className={styles.filterChipList}>
                  {CALENDAR_MEDIA_DOMAINS.map((domain) => {
                    const label = domainLabel(t, domain);
                    return (
                      <ToggleChip
                        key={domain}
                        isSelected={domains.includes(domain)}
                        onChange={() => onToggleDomain(domain)}
                        aria-label={label}
                      >
                        <Icon icon={domainIcon(domain)} size="sm" />
                        <span>{label}</span>
                      </ToggleChip>
                    );
                  })}
                </div>
              </div>

              <div className={styles.filterSection}>
                <span className={styles.filterLabel}>Sources</span>
                <div className={styles.filterChipList}>
                  {CALENDAR_SOURCES.map((source) => {
                    const label = t(`source_${source}`);
                    return (
                      <ToggleChip
                        key={source}
                        isSelected={sources.includes(source)}
                        onChange={() => onToggleSource(source)}
                        aria-label={label}
                      >
                        {label}
                      </ToggleChip>
                    );
                  })}
                </div>
              </div>
            </div>
          </Popover>

          <Button type="button" size="sm" onClick={onAddPersonalEvent}>
            + Add event
          </Button>
        </div>
      </div>
    </div>
  );
}
