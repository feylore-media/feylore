import { Link } from "react-router";
import styles from "./charts.module.css";

const CHART_PALETTE = [
  "var(--color-chart-1)",
  "var(--color-chart-2)",
  "var(--color-chart-3)",
  "var(--color-chart-4)",
  "var(--color-chart-5)",
  "var(--color-chart-6)",
  "var(--color-chart-7)",
  "var(--color-chart-8)",
] as const;

export interface HistogramBin {
  key: string;
  label: string;
  value: number;
  displayValue?: string;
}

export function VerticalHistogram({
  bins,
  onSelect,
  ariaLabel,
  emptyLabel = "No measurements recorded",
}: {
  bins: HistogramBin[];
  onSelect?: (bin: HistogramBin) => void;
  ariaLabel?: string;
  emptyLabel?: string;
}) {
  if (bins.length === 0) {
    return <p className={styles.emptyChartNote}>{emptyLabel}</p>;
  }
  const max = Math.max(1, ...bins.map((b) => b.value));
  return (
    <div className={styles.histRoot} role="group" aria-label={ariaLabel}>
      <div className={styles.histBars}>
        {bins.map((bin, idx) => {
          const pct =
            bin.value > 0
              ? Math.max(8, Math.round((bin.value / max) * 100))
              : 2;
          const color = CHART_PALETTE[idx % CHART_PALETTE.length];
          const content = (
            <>
              <span className={styles.histValue}>
                {bin.displayValue ?? bin.value}
              </span>
              <span className={styles.histTrack} aria-hidden="true">
                <span
                  className={styles.histFill}
                  style={{
                    height: `${pct}%`,
                    background: bin.value > 0 ? color : "var(--color-border)",
                    opacity: bin.value > 0 ? 1 : 0.35,
                  }}
                />
              </span>
              <span className={styles.histLabel} title={bin.label}>
                {bin.label}
              </span>
            </>
          );
          return onSelect ? (
            <button
              key={bin.key}
              type="button"
              className={styles.histColButton}
              onClick={() => onSelect(bin)}
              aria-label={`${bin.label}: ${bin.displayValue ?? bin.value}`}
            >
              {content}
            </button>
          ) : (
            <div key={bin.key} className={styles.histCol}>
              {content}
            </div>
          );
        })}
      </div>
    </div>
  );
}

export interface RadialClockHour {
  hour: number;
  value: number;
  label?: string;
}

export function RadialClockChart({
  hours,
  ariaLabel = "24-hour activity clock",
  unit = "sessions",
}: {
  hours: RadialClockHour[];
  ariaLabel?: string;
  unit?: string;
}) {
  const byHour = new Map<number, number>();
  for (const h of hours) {
    const hr = ((Math.floor(h.hour) % 24) + 24) % 24;
    byHour.set(hr, (byHour.get(hr) ?? 0) + h.value);
  }
  const all = Array.from({ length: 24 }, (_, hour) => ({
    hour,
    value: byHour.get(hour) ?? 0,
  }));
  const max = Math.max(1, ...all.map((a) => a.value));
  const peak = all.reduce(
    (best, cur) => (cur.value > best.value ? cur : best),
    all[0]!,
  );
  const cx = 110;
  const cy = 110;
  const innerR = 34;
  const maxOuterR = 88;

  return (
    <div className={styles.clockWrap}>
      <svg
        viewBox="0 0 220 220"
        className={styles.clockSvg}
        role="img"
        aria-label={ariaLabel}
      >
        <circle
          cx={cx}
          cy={cy}
          r={innerR}
          fill="var(--color-surface-muted)"
          stroke="var(--color-border-subtle)"
        />
        <circle
          cx={cx}
          cy={cy}
          r={maxOuterR}
          fill="none"
          stroke="var(--color-border-subtle)"
          strokeDasharray="2 3"
        />
        {all.map(({ hour, value }) => {
          const angle = (hour / 24) * Math.PI * 2 - Math.PI / 2;
          const len =
            value > 0
              ? innerR + 8 + ((maxOuterR - innerR - 8) * value) / max
              : innerR + 4;
          const x1 = cx + Math.cos(angle) * innerR;
          const y1 = cy + Math.sin(angle) * innerR;
          const x2 = cx + Math.cos(angle) * len;
          const y2 = cy + Math.sin(angle) * len;
          return (
            <line
              key={hour}
              x1={x1}
              y1={y1}
              x2={x2}
              y2={y2}
              stroke={
                value > 0
                  ? CHART_PALETTE[Math.floor(hour / 4) % CHART_PALETTE.length]
                  : "var(--color-border)"
              }
              strokeWidth={value > 0 ? 7 : 3}
              strokeLinecap="round"
              opacity={value > 0 ? 0.92 : 0.3}
            >
              <title>{`${String(hour).padStart(2, "0")}:00 — ${value} ${unit}`}</title>
            </line>
          );
        })}
        {[
          { label: "00", x: cx, y: 12 },
          { label: "06", x: 206, y: cy + 4 },
          { label: "12", x: cx, y: 214 },
          { label: "18", x: 14, y: cy + 4 },
        ].map((tick) => (
          <text
            key={tick.label}
            x={tick.x}
            y={tick.y}
            textAnchor="middle"
            className={styles.clockTick}
          >
            {tick.label}
          </text>
        ))}
        <text
          x={cx}
          y={cy - 2}
          textAnchor="middle"
          className={styles.donutTotal}
        >
          {`${String(peak.hour).padStart(2, "0")}:00`}
        </text>
        <text
          x={cx}
          y={cy + 14}
          textAnchor="middle"
          className={styles.donutSub}
        >
          Peak
        </text>
      </svg>
    </div>
  );
}

export function DayOfWeekBars({
  days,
  ariaLabel = "Activity by day of week",
}: {
  days: Array<{
    dayIndex: number;
    label: string;
    value: number;
    displayValue?: string;
  }>;
  ariaLabel?: string;
}) {
  return (
    <VerticalHistogram
      bins={days.map((d) => ({
        key: String(d.dayIndex),
        label: d.label,
        value: d.value,
        displayValue: d.displayValue,
      }))}
      ariaLabel={ariaLabel}
    />
  );
}

export interface StackedBarSegment {
  key: string;
  label: string;
  value: number;
}

export interface StackedBarRow {
  key: string;
  label: string;
  segments: StackedBarSegment[];
}

export function StackedBarChart({
  rows,
  ariaLabel,
}: {
  rows: StackedBarRow[];
  ariaLabel?: string;
}) {
  if (rows.length === 0) {
    return <p className={styles.emptyChartNote}>No series data in range</p>;
  }
  const seriesOrder: Array<{ key: string; label: string }> = [];
  const seen = new Set<string>();
  for (const r of rows) {
    for (const s of r.segments) {
      if (!seen.has(s.key)) {
        seen.add(s.key);
        seriesOrder.push({ key: s.key, label: s.label });
      }
    }
  }
  const rowTotals = rows.map((r) =>
    r.segments.reduce((sum, s) => sum + s.value, 0),
  );
  const maxTotal = Math.max(1, ...rowTotals);

  return (
    <div className={styles.stackedWrap} aria-label={ariaLabel}>
      <div className={styles.stackedRows}>
        {rows.map((row, idx) => {
          const total = rowTotals[idx] ?? 0;
          return (
            <div key={row.key} className={styles.stackedRow}>
              <span className={styles.barLabel} title={row.label}>
                {row.label}
              </span>
              <span
                className={styles.stackedTrack}
                style={{ width: `${Math.max(8, (total / maxTotal) * 100)}%` }}
              >
                {row.segments.map((seg) => {
                  const sIdx = seriesOrder.findIndex((o) => o.key === seg.key);
                  const pct = total > 0 ? (seg.value / total) * 100 : 0;
                  return (
                    <span
                      key={seg.key}
                      className={styles.stackedSeg}
                      style={{
                        width: `${pct}%`,
                        background: CHART_PALETTE[sIdx % CHART_PALETTE.length],
                      }}
                      title={`${row.label} · ${seg.label}: ${seg.value}`}
                    />
                  );
                })}
              </span>
              <span className={styles.barCount}>{total}</span>
            </div>
          );
        })}
      </div>
      <div className={styles.stackedLegend}>
        {seriesOrder.map((s, idx) => (
          <span key={s.key} className={styles.stackedLegendItem}>
            <span
              className={styles.donutSwatch}
              style={{ background: CHART_PALETTE[idx % CHART_PALETTE.length] }}
            />
            {s.label}
          </span>
        ))}
      </div>
    </div>
  );
}

export interface ScatterPoint {
  key: string;
  label: string;
  x: number;
  y: number;
  href?: string;
}

export function ScatterTrendChart({
  points,
  xLabel,
  yLabel,
  ariaLabel,
  showTrendLine = true,
}: {
  points: ScatterPoint[];
  xLabel: string;
  yLabel: string;
  ariaLabel?: string;
  showTrendLine?: boolean;
}) {
  if (points.length === 0) {
    return <p className={styles.emptyChartNote}>Insufficient points to plot</p>;
  }
  const w = 440;
  const h = 190;
  const pad = { top: 14, right: 16, bottom: 26, left: 34 };
  const plotW = w - pad.left - pad.right;
  const plotH = h - pad.top - pad.bottom;

  const minX = Math.min(...points.map((p) => p.x));
  const maxX = Math.max(minX + 1, ...points.map((p) => p.x));
  const minY = Math.min(...points.map((p) => p.y));
  const maxY = Math.max(minY + 1, ...points.map((p) => p.y));

  const sx = (x: number) => pad.left + ((x - minX) / (maxX - minX)) * plotW;
  const sy = (y: number) =>
    pad.top + plotH - ((y - minY) / (maxY - minY)) * plotH;

  let trend: { x1: number; y1: number; x2: number; y2: number } | null = null;
  if (showTrendLine && points.length >= 2) {
    const n = points.length;
    const sumX = points.reduce((s, p) => s + p.x, 0);
    const sumY = points.reduce((s, p) => s + p.y, 0);
    const meanX = sumX / n;
    const meanY = sumY / n;
    const num = points.reduce((s, p) => s + (p.x - meanX) * (p.y - meanY), 0);
    const den = points.reduce((s, p) => s + (p.x - meanX) ** 2, 0);
    if (den > 0) {
      const slope = num / den;
      const intercept = meanY - slope * meanX;
      trend = {
        x1: sx(minX),
        y1: sy(slope * minX + intercept),
        x2: sx(maxX),
        y2: sy(slope * maxX + intercept),
      };
    }
  }

  return (
    <svg
      viewBox={`0 0 ${w} ${h}`}
      className={styles.areaSvg}
      role="img"
      aria-label={ariaLabel ?? `${yLabel} vs ${xLabel}`}
    >
      <line
        x1={pad.left}
        y1={pad.top + plotH}
        x2={pad.left + plotW}
        y2={pad.top + plotH}
        stroke="var(--color-border)"
      />
      <line
        x1={pad.left}
        y1={pad.top}
        x2={pad.left}
        y2={pad.top + plotH}
        stroke="var(--color-border)"
      />
      {trend ? (
        <line
          x1={trend.x1}
          y1={trend.y1}
          x2={trend.x2}
          y2={trend.y2}
          stroke="var(--color-chart-2)"
          strokeWidth={2}
          strokeDasharray="4 4"
        />
      ) : null}
      {points.map((p, idx) => (
        <circle
          key={p.key}
          cx={sx(p.x)}
          cy={sy(p.y)}
          r={4.5}
          fill={CHART_PALETTE[idx % CHART_PALETTE.length]}
          stroke="var(--color-surface)"
          strokeWidth={1.2}
        >
          <title>{`${p.label}: ${xLabel} ${p.x}, ${yLabel} ${p.y}`}</title>
        </circle>
      ))}
      <text
        x={pad.left + plotW / 2}
        y={h - 6}
        textAnchor="middle"
        className={styles.clockTick}
      >
        {xLabel}
      </text>
      <text x={10} y={pad.top + 8} className={styles.clockTick}>
        {yLabel}
      </text>
    </svg>
  );
}

export interface SankeyNode {
  id: string;
  label: string;
  column: number;
}

export interface SankeyLink {
  source: string;
  target: string;
  value: number;
}

export function SankeyFlowChart({
  nodes,
  links,
  ariaLabel = "Flow diagram",
}: {
  nodes: SankeyNode[];
  links: SankeyLink[];
  ariaLabel?: string;
}) {
  if (nodes.length === 0 || links.length === 0) {
    return (
      <p className={styles.emptyChartNote}>No flow connections in range</p>
    );
  }
  const cols = [...new Set(nodes.map((n) => n.column))].sort((a, b) => a - b);
  const w = 520;
  const h = 210;
  const colW = cols.length > 1 ? (w - 140) / (cols.length - 1) : 1;

  const nodeValue = new Map<string, number>();
  for (const l of links) {
    nodeValue.set(l.source, (nodeValue.get(l.source) ?? 0) + l.value);
    nodeValue.set(l.target, (nodeValue.get(l.target) ?? 0) + l.value);
  }

  const pos = new Map<string, { x: number; y: number; h: number }>();
  for (const [ci, col] of cols.entries()) {
    const colNodes = nodes.filter((n) => n.column === col);
    const total = Math.max(
      1,
      colNodes.reduce((s, n) => s + Math.max(1, nodeValue.get(n.id) ?? 1), 0),
    );
    let y = 14;
    const availH = h - 28 - Math.max(0, colNodes.length - 1) * 8;
    for (const n of colNodes) {
      const nh = Math.max(18, ((nodeValue.get(n.id) ?? 1) / total) * availH);
      pos.set(n.id, { x: 20 + ci * colW, y, h: nh });
      y += nh + 8;
    }
  }

  return (
    <svg
      viewBox={`0 0 ${w} ${h}`}
      className={styles.areaSvg}
      role="img"
      aria-label={ariaLabel}
    >
      {links.map((l, idx) => {
        const s = pos.get(l.source);
        const t = pos.get(l.target);
        if (!s || !t) return null;
        const x1 = s.x + 14;
        const y1 = s.y + s.h / 2;
        const x2 = t.x;
        const y2 = t.y + t.h / 2;
        const mx = (x1 + x2) / 2;
        return (
          <path
            key={`${l.source}-${l.target}-${idx}`}
            d={`M ${x1} ${y1} C ${mx} ${y1}, ${mx} ${y2}, ${x2} ${y2}`}
            fill="none"
            stroke={CHART_PALETTE[idx % CHART_PALETTE.length]}
            strokeOpacity={0.42}
            strokeWidth={Math.max(2, Math.min(18, l.value * 2))}
          >
            <title>{`${l.source} → ${l.target}: ${l.value}`}</title>
          </path>
        );
      })}
      {nodes.map((n, idx) => {
        const p = pos.get(n.id);
        if (!p) return null;
        return (
          <g key={n.id}>
            <rect
              x={p.x}
              y={p.y}
              width={14}
              height={p.h}
              rx={3}
              fill={CHART_PALETTE[idx % CHART_PALETTE.length]}
            />
            <text
              x={p.x + 20}
              y={p.y + p.h / 2 + 4}
              className={styles.clockTick}
            >
              {n.label}
            </text>
          </g>
        );
      })}
    </svg>
  );
}

export function WorldChoroplethMap({
  countries,
  onSelectCountry,
  ariaLabel = "Geographic distribution",
}: {
  countries: Array<{ name: string; count: number }>;
  onSelectCountry?: (country: string) => void;
  ariaLabel?: string;
}) {
  if (countries.length === 0) {
    return (
      <p className={styles.emptyChartNote}>
        No geographic origin metadata recorded yet
      </p>
    );
  }
  const max = Math.max(1, ...countries.map((c) => c.count));
  return (
    <div className={styles.worldWrap} aria-label={ariaLabel}>
      <div className={styles.worldBadges}>
        {countries.slice(0, 12).map((c, idx) => {
          const intensity = Math.max(0.28, c.count / max);
          const color = CHART_PALETTE[idx % CHART_PALETTE.length];
          const inner = (
            <>
              <span
                className={styles.worldDot}
                style={{ background: color, opacity: intensity }}
                aria-hidden="true"
              />
              <span className={styles.worldName}>{c.name}</span>
              <strong className={styles.worldCount}>{c.count}</strong>
            </>
          );
          return onSelectCountry ? (
            <button
              key={c.name}
              type="button"
              className={styles.worldTileButton}
              onClick={() => onSelectCountry(c.name)}
            >
              {inner}
            </button>
          ) : (
            <div key={c.name} className={styles.worldTile}>
              {inner}
            </div>
          );
        })}
      </div>
    </div>
  );
}

export interface TimelineEntry {
  key: string;
  dateLabel: string;
  title: string;
  subtitle?: string;
  href?: string;
  artworkUrl?: string | null;
}

export function TimelineStrip({
  entries,
  ariaLabel = "Chronological timeline",
}: {
  entries: TimelineEntry[];
  ariaLabel?: string;
}) {
  if (entries.length === 0) {
    return <p className={styles.emptyChartNote}>No timeline events in range</p>;
  }
  return (
    <ol className={styles.timelineList} aria-label={ariaLabel}>
      {entries.map((entry) => (
        <li key={entry.key} className={styles.timelineItem}>
          <span className={styles.timelineDot} aria-hidden="true" />
          <div className={styles.timelineBody}>
            <span className={styles.timelineDate}>{entry.dateLabel}</span>
            {entry.href ? (
              <Link to={entry.href} className={styles.timelineTitle}>
                {entry.title}
              </Link>
            ) : (
              <strong className={styles.timelineTitle}>{entry.title}</strong>
            )}
            {entry.subtitle ? (
              <span className={styles.timelineSub}>{entry.subtitle}</span>
            ) : null}
          </div>
        </li>
      ))}
    </ol>
  );
}

export interface TrajectoryPoint {
  key: string;
  progressLabel: string;
  sentimentScore: number; // -2 .. +2
  note?: string | null;
  kind: "high" | "low" | "neutral";
}

export function TrajectoryChart({
  points,
  ariaLabel = "Recorded reading trajectory",
}: {
  points: TrajectoryPoint[];
  ariaLabel?: string;
}) {
  if (points.length === 0) {
    return (
      <p className={styles.emptyChartNote}>
        No user-recorded trajectory reactions yet
      </p>
    );
  }
  const w = 440;
  const h = 150;
  const pad = { top: 18, right: 20, bottom: 24, left: 20 };
  const plotW = w - pad.left - pad.right;
  const plotH = h - pad.top - pad.bottom;
  const midY = pad.top + plotH / 2;

  const coords = points.map((p, i) => ({
    ...p,
    x:
      points.length === 1
        ? pad.left + plotW / 2
        : pad.left + (i / (points.length - 1)) * plotW,
    y: midY - (Math.max(-2, Math.min(2, p.sentimentScore)) / 2) * (plotH / 2),
  }));
  const d = coords
    .map((c, i) => `${i === 0 ? "M" : "L"} ${c.x} ${c.y}`)
    .join(" ");

  return (
    <svg
      viewBox={`0 0 ${w} ${h}`}
      className={styles.areaSvg}
      role="img"
      aria-label={ariaLabel}
    >
      <line
        x1={pad.left}
        y1={midY}
        x2={pad.left + plotW}
        y2={midY}
        stroke="var(--color-border-subtle)"
        strokeDasharray="3 3"
      />
      <path d={d} fill="none" stroke="var(--color-chart-1)" strokeWidth={2.5} />
      {coords.map((c) => (
        <circle
          key={c.key}
          cx={c.x}
          cy={c.y}
          r={5}
          fill={
            c.kind === "high"
              ? "var(--color-chart-3)"
              : c.kind === "low"
                ? "var(--color-chart-5)"
                : "var(--color-chart-1)"
          }
          stroke="var(--color-surface)"
          strokeWidth={1.5}
        >
          <title>{`${c.progressLabel}: ${c.note ?? c.kind}`}</title>
        </circle>
      ))}
    </svg>
  );
}

export interface ExplainableTrait {
  key: string;
  label: string;
  valueLabel: string;
  scorePct: number;
  formulaNote: string;
}

export function TraitDnaCard({
  traits,
  sampleSize,
  minSamples = 3,
}: {
  traits: ExplainableTrait[];
  sampleSize: number;
  minSamples?: number;
}) {
  if (sampleSize < minSamples) {
    return (
      <p className={styles.emptyChartNote}>
        Needs at least {minSamples} completed works to compute explainable DNA
        traits (currently {sampleSize}).
      </p>
    );
  }
  return (
    <div className={styles.dnaList}>
      {traits.map((t, idx) => (
        <div key={t.key} className={styles.dnaRow}>
          <div className={styles.dnaHeader}>
            <span className={styles.dnaLabel}>{t.label}</span>
            <span className={styles.dnaValue}>{t.valueLabel}</span>
          </div>
          <div className={styles.barTrack} aria-hidden="true">
            <div
              className={styles.barFill}
              style={{
                width: `${Math.max(6, Math.min(100, t.scorePct))}%`,
                background: CHART_PALETTE[idx % CHART_PALETTE.length],
              }}
            />
          </div>
          <span className={styles.frameNote}>{t.formulaNote}</span>
        </div>
      ))}
    </div>
  );
}

export function RecordHighlightStrip({
  records,
}: {
  records: Array<{
    key: string;
    label: string;
    value: string;
    detail?: string;
    href?: string;
  }>;
}) {
  if (records.length === 0) {
    return (
      <p className={styles.emptyChartNote}>No personal records in range</p>
    );
  }
  return (
    <div className={styles.recordGrid}>
      {records.map((r) => (
        <div key={r.key} className={styles.recordTile}>
          <span className={styles.frameNote}>{r.label}</span>
          {r.href ? (
            <Link to={r.href} className={styles.recordValue}>
              {r.value}
            </Link>
          ) : (
            <strong className={styles.recordValue}>{r.value}</strong>
          )}
          {r.detail ? (
            <span className={styles.timelineSub}>{r.detail}</span>
          ) : null}
        </div>
      ))}
    </div>
  );
}

export function ComparisonDeltaCard({
  label,
  currentValue,
  previousValue,
  baselineLabel,
  deltaText,
  positiveIsGood = true,
  deltaPositive,
}: {
  label: string;
  currentValue: string;
  previousValue: string;
  baselineLabel: string;
  deltaText: string;
  positiveIsGood?: boolean;
  deltaPositive?: boolean;
}) {
  const toneClass =
    deltaPositive == null
      ? styles.deltaNeutral
      : deltaPositive === positiveIsGood
        ? styles.deltaUp
        : styles.deltaDown;
  return (
    <div className={styles.comparisonCard}>
      <span className={styles.frameNote}>{label}</span>
      <div className={styles.comparisonMain}>
        <strong className={styles.comparisonCurrent}>{currentValue}</strong>
        <span className={`${styles.deltaBadge} ${toneClass}`}>{deltaText}</span>
      </div>
      <span className={styles.timelineSub}>
        {baselineLabel}: {previousValue}
      </span>
    </div>
  );
}
