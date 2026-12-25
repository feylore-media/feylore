import type { RatingCriterion } from "@shared/user-ratings";

interface RatingRadarChartProps {
  criteria: readonly RatingCriterion[];
  scores: Record<string, number>;
  size?: number;
}

/**
 * Interactive SVG radar chart for CAWPILE-inspired multidimensional ratings.
 * Uses Feylore semantic CSS custom properties for dark-first & theme compliance.
 */
export function RatingRadarChart({
  criteria,
  scores,
  size = 260,
}: RatingRadarChartProps) {
  if (criteria.length < 3) return null;

  const cx = size / 2;
  const cy = size / 2;
  const radius = size * 0.34;
  const rings = [0.25, 0.5, 0.75, 1];
  const n = criteria.length;

  const pointAt = (index: number, ratio: number) => {
    const angle = (Math.PI * 2 * index) / n - Math.PI / 2;
    return {
      x: cx + Math.cos(angle) * radius * ratio,
      y: cy + Math.sin(angle) * radius * ratio,
    };
  };

  const dataPoints = criteria.map((c, i) => {
    const raw = scores[c.key] ?? 0;
    const ratio = Math.max(0, Math.min(1, raw / (c.maxScore || 10)));
    return { criterion: c, value: raw, ...pointAt(i, ratio) };
  });

  const polygonPoints = dataPoints
    .map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`)
    .join(" ");

  return (
    <svg
      width={size}
      height={size}
      viewBox={`0 0 ${size} ${size}`}
      role="img"
      aria-label="Multidimensional rating radar chart"
      style={{ maxWidth: "100%", height: "auto", overflow: "visible" }}
    >
      {rings.map((r) => {
        const ringPts = criteria
          .map((_, i) => {
            const p = pointAt(i, r);
            return `${p.x.toFixed(1)},${p.y.toFixed(1)}`;
          })
          .join(" ");
        return (
          <polygon
            key={r}
            points={ringPts}
            fill="none"
            stroke="var(--color-border)"
            strokeWidth={1}
            strokeDasharray={r < 1 ? "2 3" : undefined}
          />
        );
      })}

      {criteria.map((c, i) => {
        const outer = pointAt(i, 1);
        const labelPos = pointAt(i, 1.24);
        return (
          <g key={c.key}>
            <line
              x1={cx}
              y1={cy}
              x2={outer.x}
              y2={outer.y}
              stroke="var(--color-border)"
              strokeWidth={1}
            />
            <text
              x={labelPos.x}
              y={labelPos.y}
              textAnchor="middle"
              dominantBaseline="middle"
              fill="var(--color-text-muted)"
              fontSize="11"
            >
              {c.name.length > 14 ? `${c.name.slice(0, 13)}…` : c.name}
            </text>
          </g>
        );
      })}

      <polygon
        points={polygonPoints}
        fill="var(--color-accent)"
        fillOpacity={0.22}
        stroke="var(--color-accent)"
        strokeWidth={2}
      />

      {dataPoints.map((p) => (
        <circle
          key={p.criterion.key}
          cx={p.x}
          cy={p.y}
          r={4}
          fill="var(--color-accent)"
          stroke="var(--color-bg)"
          strokeWidth={1.5}
        >
          <title>
            {p.criterion.name}: {p.value}/{p.criterion.maxScore}
          </title>
        </circle>
      ))}
    </svg>
  );
}
