import type { ReactNode } from "react";
import { ToggleButton } from "react-aria-components";
import styles from "./forms.module.css";

export interface ToggleChipProps {
  isSelected: boolean;
  onChange: (selected: boolean) => void;
  children: ReactNode;
  icon?: ReactNode;
  count?: number;
  isDisabled?: boolean;
  className?: string;
}

/** Accessible toggleable filter chip backed by React Aria ToggleButton. */
export function ToggleChip({
  isSelected,
  onChange,
  children,
  icon,
  count,
  isDisabled,
  className = "",
}: ToggleChipProps) {
  return (
    <ToggleButton
      isSelected={isSelected}
      onChange={onChange}
      isDisabled={isDisabled}
      className={`${styles.toggleChip} ${className}`}
    >
      {icon && <span className={styles.toggleChipIcon}>{icon}</span>}
      <span>{children}</span>
      {count !== undefined && (
        <span className={styles.toggleChipCount}>{count}</span>
      )}
    </ToggleButton>
  );
}
