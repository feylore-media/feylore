import styles from "./indicators.module.css";
import {
  indicatorClass,
  type IndicatorRole,
  type IndicatorVariant,
} from "./indicator-roles";

export function Counter({
  value,
  role = "neutral",
  variant = "soft",
  className = "",
  "aria-label": ariaLabel,
}: {
  value: number;
  role?: IndicatorRole;
  variant?: Exclude<IndicatorVariant, "dot">;
  className?: string;
  "aria-label"?: string;
}) {
  return (
    <span
      className={`${styles.counter} ${indicatorClass(variant, role)} ${className}`}
      aria-label={ariaLabel}
    >
      {value.toLocaleString()}
    </span>
  );
}
