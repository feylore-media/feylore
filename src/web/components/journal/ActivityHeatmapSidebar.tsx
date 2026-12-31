import { Button } from "../primitives";
import {
  formatDurationShort,
  formatMediaLabel,
  formatSourceLabel,
  type SessionSummaryResponse,
} from "./types";
import styles from "./journal.module.css";

const MONTH_NAMES = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
];

const FULL_MONTH_NAMES = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];

function intensityClass(seconds: number): string {
  if (seconds <= 0) return styles.dayCell;
  if (seconds < 900) return `${styles.dayCell} ${styles.dayCellLvl1}`;
  if (seconds < 2400) return `${styles.dayCell} ${styles.dayCellLvl2}`;
  if (seconds < 5400) return `${styles.dayCell} ${styles.dayCellLvl3}`;
  return `${styles.dayCell} ${styles.dayCellLvl4}`;
}

export interface ActivityHeatmapSidebarProps {
  summary: SessionSummaryResponse | null;
  year: number;
  month: number;
  selectedDate: string | null;
  onYearChange: (year: number) => void;
  onMonthSelect: (month: number) => void;
  onDateSelect: (date: string | null) => void;
}

export function ActivityHeatmapSidebar({
  summary,
  year,
  month,
  selectedDate,
  onYearChange,
  onMonthSelect,
  onDateSelect,
}: ActivityHeatmapSidebarProps) {
  const byDate = new Map((summary?.dailyHeatmap ?? []).map((d) => [d.date, d]));

  const monthSummary = summary?.monthSummary;
  const mediaEntries = Object.entries(monthSummary?.byMediaType ?? {}).sort(
    ([, a], [, b]) => b - a,
  );
  const sourceEntries = Object.entries(monthSummary?.bySourceApp ?? {}).sort(
    ([, a], [, b]) => b - a,
  );
  const totalMediaSeconds = mediaEntries.reduce((sum, [, v]) => sum + v, 0);

  return (
    <aside
      className={styles.sidebarColumn}
      aria-label="Activity calendar and summary"
    >
      <div className={styles.surfaceCard}>
        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            marginBottom: "var(--space-3)",
          }}
        >
          <strong style={{ fontSize: "var(--font-size-md)" }}>{year}</strong>
          <div style={{ display: "flex", gap: "var(--space-1)" }}>
            <Button
              variant="subtle"
              size="sm"
              aria-label="Previous year"
              onClick={() => onYearChange(year - 1)}
            >
              &lsaquo;
            </Button>
            <Button
              variant="subtle"
              size="sm"
              aria-label="Next year"
              onClick={() => onYearChange(year + 1)}
            >
              &rsaquo;
            </Button>
          </div>
        </div>

        <div className={styles.heatmapGrid}>
          {MONTH_NAMES.map((label, idx) => {
            const m = idx + 1;
            const daysInMonth = new Date(year, m, 0).getDate();
            const firstWeekday = new Date(year, idx, 1).getDay();
            const cells: Array<string | null> = Array.from(
              { length: firstWeekday },
              () => null,
            );
            for (let d = 1; d <= daysInMonth; d++) {
              cells.push(
                `${year}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`,
              );
            }
            const isSelectedMonth = m === month;
            return (
              <div
                key={label}
                className={`${styles.monthMini} ${isSelectedMonth ? styles.monthMiniActive : ""}`}
              >
                <button
                  type="button"
                  onClick={() => onMonthSelect(m)}
                  className={styles.monthMiniLabel}
                  style={{
                    background: "none",
                    border: "none",
                    padding: 0,
                    textAlign: "left",
                    cursor: "pointer",
                  }}
                >
                  {label}
                </button>
                <div className={styles.monthDaysGrid}>
                  {cells.map((dateStr, cIdx) => {
                    if (!dateStr) {
                      return <span key={`pad-${cIdx}`} aria-hidden />;
                    }
                    const stat = byDate.get(dateStr);
                    const secs = stat?.activeSeconds ?? 0;
                    const isSelected = selectedDate === dateStr;
                    return (
                      <button
                        key={dateStr}
                        type="button"
                        title={`${dateStr}: ${formatDurationShort(secs)} (${stat?.sessionCount ?? 0} sessions)`}
                        aria-label={`${dateStr}: ${formatDurationShort(secs)}`}
                        className={`${intensityClass(secs)} ${isSelected ? styles.dayCellSelected : ""}`}
                        onClick={() => {
                          onMonthSelect(m);
                          onDateSelect(isSelected ? null : dateStr);
                        }}
                      />
                    );
                  })}
                </div>
              </div>
            );
          })}
        </div>

        <div
          style={{
            display: "flex",
            justifyContent: "flex-end",
            alignItems: "center",
            gap: "4px",
            marginTop: "var(--space-2)",
            fontSize: "11px",
            color: "var(--color-text-muted)",
          }}
        >
          <span>Less</span>
          <span className={styles.dayCell} style={{ width: 9, height: 9 }} />
          <span
            className={`${styles.dayCell} ${styles.dayCellLvl1}`}
            style={{ width: 9, height: 9 }}
          />
          <span
            className={`${styles.dayCell} ${styles.dayCellLvl2}`}
            style={{ width: 9, height: 9 }}
          />
          <span
            className={`${styles.dayCell} ${styles.dayCellLvl3}`}
            style={{ width: 9, height: 9 }}
          />
          <span
            className={`${styles.dayCell} ${styles.dayCellLvl4}`}
            style={{ width: 9, height: 9 }}
          />
          <span>More</span>
        </div>
      </div>

      <div className={styles.surfaceCard}>
        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            marginBottom: "var(--space-3)",
          }}
        >
          <span
            style={{
              fontSize: "var(--font-size-xs)",
              fontWeight: "var(--font-weight-semibold)",
              textTransform: "uppercase",
              letterSpacing: "0.06em",
              color: "var(--color-text-muted)",
            }}
          >
            {FULL_MONTH_NAMES[month - 1]}
          </span>
          {selectedDate ? (
            <Button
              variant="subtle"
              size="sm"
              onClick={() => onDateSelect(null)}
            >
              Clear day
            </Button>
          ) : null}
        </div>

        <div className={styles.summaryKpis}>
          <div>
            <div className={styles.kpiValue}>
              {formatDurationShort(monthSummary?.totalActiveSeconds ?? 0)}
            </div>
            <div className={styles.kpiLabel}>Time</div>
          </div>
          <div>
            <div className={styles.kpiValue}>
              {monthSummary?.activeDays ?? 0}
            </div>
            <div className={styles.kpiLabel}>Days active</div>
          </div>
          <div>
            <div className={styles.kpiValue}>
              {monthSummary?.uniqueWorks ?? 0}
            </div>
            <div className={styles.kpiLabel}>Works</div>
          </div>
          <div>
            <div className={styles.kpiValue}>
              {monthSummary?.completedCount ?? 0}
            </div>
            <div className={styles.kpiLabel}>Finished</div>
          </div>
          <div>
            <div className={styles.kpiValue}>
              {monthSummary?.journalEntriesCount ?? 0}
            </div>
            <div className={styles.kpiLabel}>Entries</div>
          </div>
          <div>
            <div className={styles.kpiValue}>
              {monthSummary?.longestDaySeconds
                ? formatDurationShort(monthSummary.longestDaySeconds)
                : "0m"}
            </div>
            <div className={styles.kpiLabel}>
              {monthSummary?.longestDayDate
                ? `Longest (${monthSummary.longestDayDate.slice(5)})`
                : "Longest day"}
            </div>
          </div>
        </div>

        {mediaEntries.length > 0 && totalMediaSeconds > 0 ? (
          <div style={{ marginTop: "var(--space-3)" }}>
            <div className={styles.breakdownBar}>
              {mediaEntries.map(([media, secs], idx) => (
                <div
                  key={media}
                  title={`${formatMediaLabel(media)}: ${formatDurationShort(secs)}`}
                  style={{
                    width: `${Math.max(4, Math.round((secs / totalMediaSeconds) * 100))}%`,
                    background: "var(--color-accent)",
                    opacity: Math.max(0.3, 1 - idx * 0.2),
                  }}
                />
              ))}
            </div>
            <div
              style={{
                display: "flex",
                flexWrap: "wrap",
                gap: "var(--space-2)",
                marginTop: "var(--space-2)",
                fontSize: "var(--font-size-xs)",
                color: "var(--color-text-muted)",
              }}
            >
              {mediaEntries.map(([media, secs]) => (
                <span key={media}>
                  {formatMediaLabel(media)} {formatDurationShort(secs)}
                </span>
              ))}
            </div>
          </div>
        ) : null}

        {sourceEntries.length > 0 ? (
          <div
            style={{
              display: "flex",
              flexWrap: "wrap",
              gap: "var(--space-2)",
              marginTop: "var(--space-3)",
              paddingTop: "var(--space-2)",
              borderTop: "1px solid var(--color-border)",
              fontSize: "var(--font-size-xs)",
              color: "var(--color-text-muted)",
            }}
          >
            {sourceEntries.map(([src, secs]) => (
              <span key={src}>
                {formatSourceLabel(src)} {formatDurationShort(secs)}
              </span>
            ))}
          </div>
        ) : null}
      </div>
    </aside>
  );
}
