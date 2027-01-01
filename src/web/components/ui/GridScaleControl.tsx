import { Icon } from "../icons/Icon";
import { UiGridScaleIcon } from "../icons/ui-icons";
import { Popover } from "./Popover";
import { Slider } from "./Slider";
import {
  GRID_SCALE_LABELS,
  GRID_SCALE_MAX,
  GRID_SCALE_MIN,
} from "./grid-scale";
import styles from "./grid-scale.module.css";

/**
 * Compact Solar icon-triggered Grid Scale control backed by React Aria Popover & Slider.
 * Adjusts artwork tile size and responsive column counts while preserving natural aspect
 * ratios. Automatically hides when not in grid view (`visible={false}`).
 */
export function GridScaleControl({
  value,
  onChange,
  visible = true,
  label = "Grid scale",
  className = "",
}: {
  value: number;
  onChange: (value: number) => void;
  visible?: boolean;
  label?: string;
  className?: string;
}) {
  if (!visible) return null;

  const clamped = Math.min(
    GRID_SCALE_MAX,
    Math.max(GRID_SCALE_MIN, Math.round(value)),
  );

  return (
    <Popover
      ariaLabel={label}
      triggerClassName={`${styles.trigger} ${className}`.trim()}
      className={styles.popover}
      trigger={
        <span className={styles.triggerInner} title={label}>
          <Icon icon={UiGridScaleIcon} size="sm" />
        </span>
      }
    >
      <div className={styles.panel}>
        <Slider
          label={label}
          value={clamped}
          onChange={onChange}
          minValue={GRID_SCALE_MIN}
          maxValue={GRID_SCALE_MAX}
          step={1}
          formatValue={(v) => GRID_SCALE_LABELS[v] ?? `${v}`}
        />
        <div className={styles.scaleStops} aria-hidden="true">
          <span>Dense</span>
          <span>Large</span>
        </div>
      </div>
    </Popover>
  );
}
