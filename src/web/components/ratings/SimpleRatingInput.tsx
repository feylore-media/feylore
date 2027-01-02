import { useId, useState } from "react";
import type { SimpleRatingScale } from "@shared/user-ratings";
import { Select } from "../primitives";
import styles from "./subject-rating.module.css";

export interface SimpleRatingInputProps {
  scale: SimpleRatingScale;
  value: number | null;
  disabled?: boolean;
  onChange: (value: number) => void;
  ariaLabel?: string;
}

const STARS = [1, 2, 3, 4, 5] as const;
const TEN_VALUES = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10] as const;

const STAR_PATH =
  "M12 2.25l2.92 5.91 6.53.95-4.72 4.6 1.11 6.5L12 17.14l-5.84 3.07 1.11-6.5-4.72-4.6 6.53-.95L12 2.25z";

function StarSvg({
  fillState,
  clipId,
}: {
  fillState: "full" | "half" | "empty";
  clipId: string;
}) {
  return (
    <svg
      viewBox="0 0 24 24"
      width="22"
      height="22"
      aria-hidden="true"
      className={styles.starSvg}
    >
      {fillState === "half" && (
        <defs>
          <clipPath id={clipId}>
            <rect x="0" y="0" width="12" height="24" />
          </clipPath>
        </defs>
      )}
      <path
        d={STAR_PATH}
        fill="none"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinejoin="round"
        className={styles.starOutline}
      />
      {fillState === "full" && (
        <path d={STAR_PATH} className={styles.starFill} />
      )}
      {fillState === "half" && (
        <path
          d={STAR_PATH}
          clipPath={`url(#${clipId})`}
          className={styles.starFill}
        />
      )}
    </svg>
  );
}

/**
 * Reusable purpose-built rating input supporting 5-star whole, 5-star half,
 * and single-line 1-10 numerical scales (with a compact select fallback for
 * exceptionally narrow containers).
 */
export function SimpleRatingInput({
  scale,
  value,
  disabled = false,
  onChange,
  ariaLabel = "Rate item",
}: SimpleRatingInputProps) {
  const [hoverValue, setHoverValue] = useState<number | null>(null);
  const uid = useId();

  if (scale === "10_point" || scale === "10_point_whole") {
    return (
      <div className={styles.tenWrap}>
        <div
          className={styles.tenStrip}
          role="radiogroup"
          aria-label={ariaLabel}
        >
          {TEN_VALUES.map((n) => {
            const selected = value != null && Math.abs(value - n) < 0.05;
            return (
              <button
                key={n}
                type="button"
                role="radio"
                aria-checked={selected}
                aria-label={`Rate ${n} out of 10`}
                disabled={disabled}
                className={`${styles.tenPill} ${selected ? styles.tenPillActive : ""}`}
                onClick={() => onChange(n)}
              >
                {n}
              </button>
            );
          })}
        </div>
        <div className={styles.tenCompactFallback}>
          <Select
            aria-label={ariaLabel}
            disabled={disabled}
            value={value != null ? String(Math.round(value)) : ""}
            onChange={(e) => {
              const num = Number(e.target.value);
              if (Number.isFinite(num) && num >= 1 && num <= 10) {
                onChange(num);
              }
            }}
          >
            <option value="">Select rating (1–10)</option>
            {TEN_VALUES.map((n) => (
              <option key={n} value={String(n)}>
                {n} / 10
              </option>
            ))}
          </Select>
        </div>
      </div>
    );
  }

  const allowHalf = scale === "5_star_half";
  const displayValue = hoverValue ?? value ?? 0;

  return (
    <div
      className={styles.starGroup}
      role="radiogroup"
      aria-label={ariaLabel}
      onMouseLeave={() => setHoverValue(null)}
    >
      {STARS.map((star) => {
        const fillState: "full" | "half" | "empty" =
          displayValue >= star - 0.1
            ? "full"
            : allowHalf && displayValue >= star - 0.6
              ? "half"
              : "empty";

        if (!allowHalf) {
          const selected = value != null && Math.abs(value - star) < 0.05;
          return (
            <button
              key={star}
              type="button"
              role="radio"
              aria-checked={selected}
              aria-label={`Rate ${star} out of 5 stars`}
              disabled={disabled}
              className={styles.starWholeBtn}
              onMouseEnter={() => setHoverValue(star)}
              onFocus={() => setHoverValue(star)}
              onBlur={() => setHoverValue(null)}
              onClick={() => onChange(star)}
            >
              <StarSvg fillState={fillState} clipId={`${uid}-s-${star}`} />
            </button>
          );
        }

        const halfVal = star - 0.5;
        const halfSelected = value != null && Math.abs(value - halfVal) < 0.05;
        const fullSelected = value != null && Math.abs(value - star) < 0.05;

        return (
          <span key={star} className={styles.starHalfSlot}>
            <StarSvg fillState={fillState} clipId={`${uid}-h-${star}`} />
            <button
              type="button"
              role="radio"
              aria-checked={halfSelected}
              aria-label={`Rate ${halfVal} out of 5 stars`}
              disabled={disabled}
              className={styles.starHitLeft}
              onMouseEnter={() => setHoverValue(halfVal)}
              onFocus={() => setHoverValue(halfVal)}
              onBlur={() => setHoverValue(null)}
              onClick={() => onChange(halfVal)}
            />
            <button
              type="button"
              role="radio"
              aria-checked={fullSelected}
              aria-label={`Rate ${star} out of 5 stars`}
              disabled={disabled}
              className={styles.starHitRight}
              onMouseEnter={() => setHoverValue(star)}
              onFocus={() => setHoverValue(star)}
              onBlur={() => setHoverValue(null)}
              onClick={() => onChange(star)}
            />
          </span>
        );
      })}
      <span className={styles.starReadout} aria-live="polite">
        {displayValue > 0 ? `${displayValue}/5` : "Unrated"}
      </span>
    </div>
  );
}
