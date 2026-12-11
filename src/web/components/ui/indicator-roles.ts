import styles from "./indicators.module.css";

export type IndicatorRole =
  | "neutral"
  | "accent"
  | "info"
  | "success"
  | "warning"
  | "danger"
  | "planned"
  | "active"
  | "paused"
  | "completed"
  | "abandoned";

export type IndicatorVariant = "soft" | "solid" | "outline" | "dot";

const soft: Record<IndicatorRole, string> = {
  neutral: styles.softNeutral,
  accent: styles.softAccent,
  info: styles.softInfo,
  success: styles.softSuccess,
  warning: styles.softWarning,
  danger: styles.softDanger,
  planned: styles.softPlanned,
  active: styles.softActive,
  paused: styles.softPaused,
  completed: styles.softCompleted,
  abandoned: styles.softAbandoned,
};

const solid: Record<IndicatorRole, string> = {
  neutral: styles.solidNeutral,
  accent: styles.solidAccent,
  info: styles.solidInfo,
  success: styles.solidSuccess,
  warning: styles.solidWarning,
  danger: styles.solidDanger,
  planned: styles.solidPlanned,
  active: styles.solidActive,
  paused: styles.solidPaused,
  completed: styles.solidCompleted,
  abandoned: styles.solidAbandoned,
};

const outline: Record<IndicatorRole, string> = {
  neutral: styles.outlineNeutral,
  accent: styles.outlineAccent,
  info: styles.outlineInfo,
  success: styles.outlineSuccess,
  warning: styles.outlineWarning,
  danger: styles.outlineDanger,
  planned: styles.outlinePlanned,
  active: styles.outlineActive,
  paused: styles.outlinePaused,
  completed: styles.outlineCompleted,
  abandoned: styles.outlineAbandoned,
};

const dot: Record<IndicatorRole, string> = {
  neutral: styles.dotNeutral,
  accent: styles.dotAccent,
  info: styles.dotInfo,
  success: styles.dotSuccess,
  warning: styles.dotWarning,
  danger: styles.dotDanger,
  planned: styles.dotPlanned,
  active: styles.dotActive,
  paused: styles.dotPaused,
  completed: styles.dotCompleted,
  abandoned: styles.dotAbandoned,
};

export function indicatorClass(
  variant: IndicatorVariant,
  role: IndicatorRole,
): string {
  switch (variant) {
    case "solid":
      return solid[role];
    case "outline":
      return outline[role];
    case "dot":
      return dot[role];
    default:
      return soft[role];
  }
}
