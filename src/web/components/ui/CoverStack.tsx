import { Icon } from "../icons/Icon";
import { UiBookIcon } from "../icons/ui-icons";
import styles from "./cover-stack.module.css";

export interface CoverStackProps {
  /** Bounded up to 5 cover file IDs rendered as a fanned/stacked book-cover composition. */
  coverFileIds: string[];
  title: string;
  size?: "sm" | "md" | "lg";
  className?: string;
}

const COUNT_CLASSES: Record<number, string> = {
  1: styles.count1!,
  2: styles.count2!,
  3: styles.count3!,
  4: styles.count4!,
  5: styles.count5!,
};

const SLOT_CLASSES = [
  styles.slot0!,
  styles.slot1!,
  styles.slot2!,
  styles.slot3!,
  styles.slot4!,
];

/**
 * Shared fanned/stacked artwork composition for Series, Collections, and Shelves.
 * Uses bounded lazy image requests (max 5 covers) and handles 0/1/multi-item sets gracefully.
 */
export function CoverStack({
  coverFileIds,
  title,
  size = "md",
  className = "",
}: CoverStackProps) {
  const bounded = coverFileIds.filter(Boolean).slice(0, 5);
  const stageSizeClass =
    size === "sm"
      ? styles.stackStageSm
      : size === "lg"
        ? styles.stackStageLg
        : "";

  // Reorder so the primary cover (#1) is centered foreground on 3- and 5-cover fans
  let ordered = bounded;
  if (bounded.length === 3) {
    ordered = [bounded[1]!, bounded[0]!, bounded[2]!];
  } else if (bounded.length === 5) {
    ordered = [bounded[3]!, bounded[1]!, bounded[0]!, bounded[2]!, bounded[4]!];
  }

  const monogram =
    title
      .trim()
      .split(/\s+/)
      .filter((w) => !/^(the|a|an)$/i.test(w))
      .slice(0, 2)
      .map((w) => w[0]?.toUpperCase() ?? "")
      .join("") || title.charAt(0).toUpperCase();

  return (
    <div
      className={`${styles.stackStage} ${stageSizeClass} ${className}`}
      aria-hidden="true"
    >
      <div
        className={`${styles.fan} ${bounded.length > 0 ? (COUNT_CLASSES[bounded.length] ?? styles.count5) : ""}`}
      >
        {bounded.length === 0 ? (
          <div className={styles.fallbackPlate}>
            <Icon icon={UiBookIcon} size="lg" />
            <span className={styles.fallbackMonogram}>{monogram}</span>
            <span className={styles.fallbackTitle}>{title}</span>
          </div>
        ) : (
          ordered.map((fileId, idx) => (
            <div
              key={`${fileId}-${idx}`}
              className={`${styles.coverSlot} ${SLOT_CLASSES[idx] ?? ""}`}
            >
              <img
                src={`/api/v1/files/${encodeURIComponent(fileId)}/content`}
                alt=""
                loading="lazy"
                decoding="async"
                className={styles.coverImg}
              />
            </div>
          ))
        )}
      </div>
    </div>
  );
}
