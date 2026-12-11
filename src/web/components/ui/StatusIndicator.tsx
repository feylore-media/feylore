import styles from "./indicators.module.css";
import {
  indicatorClass,
  type IndicatorRole,
  type IndicatorVariant,
} from "./indicator-roles";

export function StatusIndicator({
  label,
  role = "neutral",
  variant = "soft",
  className = "",
}: {
  label: string;
  role?: IndicatorRole;
  variant?: IndicatorVariant;
  className?: string;
}) {
  if (variant === "dot") {
    return (
      <span
        className={`${styles.status} ${indicatorClass("dot", role)} ${className}`}
      >
        <span className={styles.dot} aria-hidden="true" />
        <span className={styles.label}>{label}</span>
      </span>
    );
  }

  return (
    <span
      className={`${styles.status} ${styles.badge} ${indicatorClass(variant, role)} ${className}`}
    >
      <span className={styles.label}>{label}</span>
    </span>
  );
}
