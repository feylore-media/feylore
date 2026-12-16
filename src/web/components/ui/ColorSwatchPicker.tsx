import { contrastRatio } from "@shared/profile-cosmetics";
import { Input } from "../primitives";
import { StatusIndicator } from "./StatusIndicator";
import styles from "./forms.module.css";

export interface ColorSwatchOption {
  key: string;
  label: string;
  color: string;
}

export interface ContrastTarget {
  label: string;
  backgroundHex: string;
  /** Minimum WCAG ratio: 4.5 for normal text, 3.0 for large text / non-text UI elements. */
  minRatio: number;
}

export interface ColorSwatchPickerProps {
  label: string;
  id?: string;
  value: string;
  onChange: (value: string) => void;
  swatches: readonly ColorSwatchOption[];
  allowCustomHex?: boolean;
  customHexPlaceholder?: string;
  contrastTargets?: readonly ContrastTarget[];
  isDisabled?: boolean;
  className?: string;
}

const HEX_COLOR_RE = /^#[0-9a-fA-F]{3}([0-9a-fA-F]{3})?$/;

/**
 * Shared color swatch + optional hex input picker with live WCAG contrast evaluation
 * against actual rendered foreground/background targets (4.5:1 normal text, 3:1 large text/UI).
 */
export function ColorSwatchPicker({
  label,
  id,
  value,
  onChange,
  swatches,
  allowCustomHex = true,
  customHexPlaceholder = "#6b4f8a",
  contrastTargets,
  isDisabled = false,
  className = "",
}: ColorSwatchPickerProps) {
  const isCustomHex = HEX_COLOR_RE.test(value.trim());

  const contrastResults =
    isCustomHex && contrastTargets?.length
      ? contrastTargets.map((target) => {
          const ratio = contrastRatio(value.trim(), target.backgroundHex);
          const passes = ratio !== null && ratio >= target.minRatio;
          return { ...target, ratio, passes };
        })
      : null;

  const failingTargets = contrastResults?.filter((r) => !r.passes) ?? [];

  return (
    <div className={`${styles.colorPicker} ${className}`}>
      <span className={styles.label}>{label}</span>
      <div className={styles.swatchList} role="radiogroup" aria-label={label}>
        {swatches.map((swatch) => {
          const selected = value === swatch.key;
          return (
            <button
              key={swatch.key}
              type="button"
              role="radio"
              aria-checked={selected}
              aria-label={swatch.label}
              title={swatch.label}
              disabled={isDisabled}
              className={styles.swatchButton}
              data-selected={selected ? "true" : undefined}
              onClick={() => onChange(swatch.key)}
            >
              <span
                className={styles.swatchDot}
                style={{ background: swatch.color }}
                aria-hidden="true"
              />
              <span className={styles.swatchLabel}>{swatch.label}</span>
            </button>
          );
        })}
      </div>
      {allowCustomHex ? (
        <div className={styles.colorHexRow}>
          <Input
            id={id}
            value={isCustomHex ? value : ""}
            placeholder={customHexPlaceholder}
            aria-label={`${label} hex`}
            disabled={isDisabled}
            maxLength={7}
            className={styles.colorHexInput}
            onChange={(e) => onChange(e.target.value)}
          />
          {contrastResults ? (
            failingTargets.length > 0 ? (
              <StatusIndicator
                role="warning"
                variant="dot"
                label={`Low contrast on ${failingTargets[0].label} (${(failingTargets[0].ratio ?? 0).toFixed(1)}:1 < ${failingTargets[0].minRatio.toFixed(1)}:1)`}
              />
            ) : (
              <StatusIndicator
                role="success"
                variant="dot"
                label={`WCAG contrast OK (${Math.min(...contrastResults.map((r) => r.ratio ?? 0)).toFixed(1)}:1)`}
              />
            )
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
