import styles from "./indicators.module.css";
import {
  indicatorClass,
  type IndicatorRole,
} from "./indicator-roles";

export function FilterChip({
  children,
  role = "accent",
  onRemove,
  removeLabel = "Remove",
  className = "",
}: {
  children: React.ReactNode;
  role?: IndicatorRole;
  onRemove?: () => void;
  removeLabel?: string;
  className?: string;
}) {
  return (
    <span
      className={`${styles.filterChip} ${indicatorClass("soft", role)} ${className}`}
    >
      <span className={styles.label}>{children}</span>
      {onRemove ? (
        <button
          type="button"
          className={styles.remove}
          onClick={onRemove}
          aria-label={removeLabel}
        >
          ×
        </button>
      ) : null}
    </span>
  );
}
