import type { ReactNode } from "react";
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

export function ChartFrame({
  title,
  note,
  children,
}: {
  title: string;
  note?: string | null;
  children: ReactNode;
}) {
  return (
    <figure className={styles.frame} style={{ margin: 0 }}>
      <figcaption className={styles.frameHeader}>
        <h3 className={styles.frameTitle}>{title}</h3>
        {note ? <span className={styles.frameNote}>{note}</span> : null}
      </figcaption>
      {children}
    </figure>
  );
}

export interface HorizontalBarItem {
  key: string;
  label: string;
  value: number;
  displayValue?: string;
}

export function HorizontalBarChart({
  items,
  onSelect,
  ariaLabel,
}: {
  items: HorizontalBarItem[];
  onSelect?: (item: HorizontalBarItem) => void;
  ariaLabel?: string;
}) {
  const max = Math.max(1, ...items.map((i) => i.value));
  return (
    <ul className={styles.barList} aria-label={ariaLabel}>
      {items.map((item, idx) => {
        const pct = Math.max(4, Math.round((item.value / max) * 100));
        const color = CHART_PALETTE[idx % CHART_PALETTE.length];
        const inner = (
          <>
            <span className={styles.barLabel} title={item.label}>
              {item.label}
            </span>
            <span className={styles.barTrack} aria-hidden="true">
              <span
                className={styles.barFill}
                style={{
                  width: `${pct}%`,
                  background: color,
                  display: "block",
                }}
              />
            </span>
            <span className={styles.barCount}>
              {item.displayValue ?? item.value}
            </span>
          </>
        );
        return (
          <li key={item.key}>
            {onSelect ? (
              <button
                type="button"
                className={styles.barRowButton}
                onClick={() => onSelect(item)}
              >
                {inner}
              </button>
            ) : (
              <div className={styles.barRowStatic}>{inner}</div>
            )}
          </li>
        );
      })}
    </ul>
  );
}

export function DonutChart({
  slices,
  centerLabel,
}: {
  slices: Array<{ key: string; label: string; value: number }>;
  centerLabel?: string;
}) {
  const total = slices.reduce((s, x) => s + x.value, 0);
  if (total <= 0) return null;
  const r = 46;
  const c = 2 * Math.PI * r;
  let offset = 0;

  return (
    <div className={styles.donutWrap}>
      <svg
        viewBox="0 0 120 120"
        width="132"
        height="132"
        role="img"
        aria-label={centerLabel ?? "Breakdown"}
      >
        <circle
          cx="60"
          cy="60"
          r={r}
          fill="none"
          stroke="var(--color-surface-recessed)"
          strokeWidth="16"
        />
        {slices.map((slice, idx) => {
          const frac = slice.value / total;
          const dash = frac * c;
          const curOffset = offset;
          offset += dash;
          return (
            <circle
              key={slice.key}
              cx="60"
              cy="60"
              r={r}
              fill="none"
              stroke={CHART_PALETTE[idx % CHART_PALETTE.length]}
              strokeWidth="16"
              strokeDasharray={`${dash} ${c - dash}`}
              strokeDashoffset={-curOffset}
              transform="rotate(-90 60 60)"
            >
              <title>{`${slice.label}: ${slice.value} (${Math.round(frac * 100)}%)`}</title>
            </circle>
          );
        })}
        <text
          x="60"
          y="63"
          textAnchor="middle"
          fill="var(--color-text)"
          fontSize="16"
          fontWeight="700"
        >
          {centerLabel ?? total}
        </text>
      </svg>
      <ul className={styles.donutLegend}>
        {slices.map((slice, idx) => (
          <li key={slice.key} className={styles.donutLegendItem}>
            <span className={styles.legendLabelWrap}>
              <span
                className={styles.swatch}
                style={{
                  background: CHART_PALETTE[idx % CHART_PALETTE.length],
                }}
              />
              <span>{slice.label}</span>
            </span>
            <span className={styles.barCount}>
              {slice.value} ({Math.round((slice.value / total) * 100)}%)
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

export function AreaLineChart({
  points,
  ariaLabel = "Trend",
}: {
  points: Array<{ label: string; value: number }>;
  ariaLabel?: string;
}) {
  if (points.length === 0) return null;
  const w = 480;
  const h = 150;
  const pad = 16;
  const max = Math.max(1, ...points.map((p) => p.value));
  const stepX = points.length > 1 ? (w - pad * 2) / (points.length - 1) : 0;
  const coords = points.map((p, i) => ({
    x: pad + i * stepX,
    y: h - pad - (p.value / max) * (h - pad * 2),
    ...p,
  }));
  const linePath = coords
    .map((c, i) => `${i === 0 ? "M" : "L"}${c.x.toFixed(1)},${c.y.toFixed(1)}`)
    .join(" ");
  const areaPath = `${linePath} L${coords[coords.length - 1].x.toFixed(1)},${h - pad} L${coords[0].x.toFixed(1)},${h - pad} Z`;

  return (
    <svg
      viewBox={`0 0 ${w} ${h}`}
      className={styles.svgResponsive}
      role="img"
      aria-label={ariaLabel}
    >
      <defs>
        <linearGradient id="feyloreAreaGrad" x1="0" y1="0" x2="0" y2="1">
          <stop
            offset="0%"
            stopColor="var(--color-chart-1)"
            stopOpacity="0.4"
          />
          <stop
            offset="100%"
            stopColor="var(--color-chart-1)"
            stopOpacity="0"
          />
        </linearGradient>
      </defs>
      <path d={areaPath} fill="url(#feyloreAreaGrad)" />
      <path
        d={linePath}
        fill="none"
        stroke="var(--color-chart-1)"
        strokeWidth="2.5"
        strokeLinejoin="round"
      />
      {coords.map((c) => (
        <circle
          key={c.label}
          cx={c.x}
          cy={c.y}
          r="3.5"
          fill="var(--color-chart-1)"
        >
          <title>{`${c.label}: ${c.value}`}</title>
        </circle>
      ))}
    </svg>
  );
}

const DAY_NAMES = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"] as const;
const HOUR_LABELS = ["12a", "4a", "8a", "12p", "4p", "8p"] as const;

export function TimeOfDayHeatmap({
  cells,
}: {
  cells: Array<{ dayOfWeek: number; hourBlock: number; count: number }>;
}) {
  const max = Math.max(1, ...cells.map((c) => c.count));
  const lookup = new Map(
    cells.map((c) => [`${c.dayOfWeek}:${c.hourBlock}`, c.count]),
  );
  const heatVar = (count: number) => {
    if (count <= 0) return "var(--color-heat-0)";
    const ratio = count / max;
    if (ratio < 0.25) return "var(--color-heat-1)";
    if (ratio < 0.5) return "var(--color-heat-2)";
    if (ratio < 0.75) return "var(--color-heat-3)";
    return "var(--color-heat-4)";
  };

  return (
    <div className={styles.todGrid} role="grid" aria-label="Time of day habits">
      <span />
      {HOUR_LABELS.map((h) => (
        <span key={h} className={styles.todHeader}>
          {h}
        </span>
      ))}
      {DAY_NAMES.map((day, dIdx) => (
        <>
          <span key={`lbl-${day}`} className={styles.todDay}>
            {day}
          </span>
          {[0, 4, 8, 12, 16, 20].map((hr) => {
            const count = lookup.get(`${dIdx}:${hr}`) ?? 0;
            return (
              <div
                key={`${dIdx}-${hr}`}
                className={styles.todCell}
                style={{ background: heatVar(count) }}
                title={`${day} ${hr}:00–${hr + 4}:00: ${count} events`}
                aria-label={`${day} ${hr}:00: ${count} events`}
              />
            );
          })}
        </>
      ))}
    </div>
  );
}

export function RadarChart({
  axes,
  maxValue = 10,
}: {
  axes: Array<{ label: string; value: number }>;
  maxValue?: number;
}) {
  if (axes.length < 3) return null;
  const cx = 140;
  const cy = 120;
  const r = 76;
  const n = axes.length;
  const pointAt = (idx: number, val: number) => {
    const angle = (Math.PI * 2 * idx) / n - Math.PI / 2;
    const dist = (Math.max(0, Math.min(maxValue, val)) / maxValue) * r;
    return {
      x: cx + Math.cos(angle) * dist,
      y: cy + Math.sin(angle) * dist,
    };
  };
  const poly = axes
    .map((a, i) => {
      const p = pointAt(i, a.value);
      return `${p.x.toFixed(1)},${p.y.toFixed(1)}`;
    })
    .join(" ");

  return (
    <svg
      viewBox="0 0 280 240"
      className={styles.svgResponsive}
      role="img"
      aria-label="Multidimensional rating radar"
    >
      {[0.25, 0.5, 0.75, 1].map((ring) => (
        <polygon
          key={ring}
          points={axes
            .map((_, i) => {
              const p = pointAt(i, maxValue * ring);
              return `${p.x.toFixed(1)},${p.y.toFixed(1)}`;
            })
            .join(" ")}
          fill="none"
          stroke="var(--color-border-subtle)"
          strokeWidth="1"
        />
      ))}
      <polygon
        points={poly}
        fill="var(--color-accent-subtle)"
        stroke="var(--color-chart-1)"
        strokeWidth="2"
      />
      {axes.map((a, i) => {
        const outer = pointAt(i, maxValue * 1.24);
        return (
          <text
            key={a.label}
            x={outer.x}
            y={outer.y}
            textAnchor="middle"
            dominantBaseline="middle"
            fill="var(--color-text-muted)"
            fontSize="10.5"
          >
            {`${a.label} (${a.value})`}
          </text>
        );
      })}
    </svg>
  );
}

export function Treemap({
  items,
  onSelect,
}: {
  items: Array<{ key: string; label: string; value: number }>;
  onSelect?: (item: { key: string; label: string; value: number }) => void;
}) {
  const total = Math.max(
    1,
    items.reduce((s, i) => s + i.value, 0),
  );
  return (
    <div className={styles.treemap}>
      {items.map((item, idx) => {
        const basis = Math.max(18, Math.round((item.value / total) * 100));
        return (
          <button
            key={item.key}
            type="button"
            className={styles.treemapTile}
            style={{
              flex: `${basis} 1 ${Math.max(5.5, basis * 0.18)}rem`,
              background: `color-mix(in srgb, ${CHART_PALETTE[idx % CHART_PALETTE.length]} 24%, var(--color-surface-recessed))`,
            }}
            onClick={() => onSelect?.(item)}
          >
            <span style={{ fontWeight: 600, fontSize: "0.85rem" }}>
              {item.label}
            </span>
            <span className={styles.barCount}>{item.value}</span>
          </button>
        );
      })}
    </div>
  );
}

export function ArtworkMosaic({
  items,
}: {
  items: Array<{
    subjectId: string;
    title: string;
    href?: string | null;
    coverFileId?: string | null;
  }>;
}) {
  return (
    <div className={styles.mosaicGrid}>
      {items.map((item) => {
        const content = item.coverFileId ? (
          <img
            src={`/api/v1/files/${item.coverFileId}/content`}
            alt={item.title}
            className={styles.mosaicImg}
            loading="lazy"
          />
        ) : (
          <div className={styles.mosaicFallback}>{item.title}</div>
        );
        return item.href ? (
          <Link
            key={item.subjectId}
            to={item.href}
            className={styles.mosaicItem}
            title={item.title}
          >
            {content}
          </Link>
        ) : (
          <div
            key={item.subjectId}
            className={styles.mosaicItem}
            title={item.title}
          >
            {content}
          </div>
        );
      })}
    </div>
  );
}

export function ProgressRing({
  value,
  max,
  label,
}: {
  value: number;
  max: number;
  label?: string;
}) {
  const pct = max > 0 ? Math.min(1, Math.max(0, value / max)) : 0;
  const r = 24;
  const c = 2 * Math.PI * r;
  return (
    <svg
      viewBox="0 0 60 60"
      width="56"
      height="56"
      role="img"
      aria-label={label ?? `${Math.round(pct * 100)}%`}
    >
      <circle
        cx="30"
        cy="30"
        r={r}
        fill="none"
        stroke="var(--color-surface-recessed)"
        strokeWidth="6"
      />
      <circle
        cx="30"
        cy="30"
        r={r}
        fill="none"
        stroke="var(--color-chart-1)"
        strokeWidth="6"
        strokeDasharray={`${pct * c} ${c}`}
        strokeLinecap="round"
        transform="rotate(-90 30 30)"
      />
      <text
        x="30"
        y="34"
        textAnchor="middle"
        fill="var(--color-text)"
        fontSize="12"
        fontWeight="700"
      >
        {`${Math.round(pct * 100)}%`}
      </text>
    </svg>
  );
}
