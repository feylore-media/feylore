import styles from "./indicators.module.css";
import {
  indicatorClass,
  type IndicatorRole,
  type IndicatorVariant,
} from "./indicator-roles";

export function Tag({
  children,
  role = "neutral",
  variant = "outline",
  className = "",
}: {
  children: React.ReactNode;
  role?: IndicatorRole;
  variant?: Exclude<IndicatorVariant, "dot">;
  className?: string;
}) {
  return (
    <span
      className={`${styles.tag} ${indicatorClass(variant, role)} ${className}`}
    >
      <span className={styles.label}>{children}</span>
    </span>
  );
}
