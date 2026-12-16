import {
  Label,
  Slider as AriaSlider,
  SliderOutput,
  SliderThumb,
  SliderTrack,
} from "react-aria-components";
import styles from "./forms.module.css";

export interface SliderProps {
  label?: string;
  id?: string;
  value?: number;
  defaultValue?: number;
  onChange?: (value: number) => void;
  onChangeEnd?: (value: number) => void;
  minValue?: number;
  maxValue?: number;
  step?: number;
  formatValue?: (value: number) => string;
  isDisabled?: boolean;
  className?: string;
  "aria-label"?: string;
}

/**
 * Shared accessible range slider built on React Aria.
 */
export function Slider({
  label,
  id,
  value,
  defaultValue,
  onChange,
  onChangeEnd,
  minValue = 0,
  maxValue = 100,
  step = 1,
  formatValue,
  isDisabled = false,
  className = "",
  "aria-label": ariaLabel,
}: SliderProps) {
  return (
    <AriaSlider
      value={value}
      defaultValue={defaultValue}
      onChange={onChange}
      onChangeEnd={onChangeEnd}
      minValue={minValue}
      maxValue={maxValue}
      step={step}
      isDisabled={isDisabled}
      aria-label={!label ? ariaLabel : undefined}
      className={`${styles.slider} ${className}`}
    >
      {label ? (
        <div className={styles.sliderHeader}>
          <Label className={styles.label}>{label}</Label>
          <SliderOutput className={styles.sliderOutput}>
            {({ state }) =>
              formatValue
                ? formatValue(state.values[0] ?? minValue)
                : state.getThumbValueLabel(0)
            }
          </SliderOutput>
        </div>
      ) : null}
      <SliderTrack className={styles.sliderTrack}>
        {({ state }) => (
          <>
            <div className={styles.sliderTrackBg} aria-hidden="true" />
            <div
              className={styles.sliderTrackFill}
              style={{ width: `${state.getThumbPercent(0) * 100}%` }}
              aria-hidden="true"
            />
            <SliderThumb id={id} className={styles.sliderThumb} />
          </>
        )}
      </SliderTrack>
    </AriaSlider>
  );
}
