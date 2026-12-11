import { Button } from "../primitives";
import styles from "./collection-density.module.css";

export type CollectionDensity = "comfortable" | "compact";

export function CollectionDensityControl({
  value,
  onChange,
  comfortableLabel = "Comfortable",
  compactLabel = "Compact",
}: {
  value: CollectionDensity;
  onChange: (value: CollectionDensity) => void;
  comfortableLabel?: string;
  compactLabel?: string;
}) {
  return (
    <div
      className={styles.group}
      role="group"
      aria-label="Collection density"
    >
      <Button
        type="button"
        aria-pressed={value === "comfortable"}
        onClick={() => onChange("comfortable")}
      >
        {comfortableLabel}
      </Button>
      <Button
        type="button"
        aria-pressed={value === "compact"}
        onClick={() => onChange("compact")}
      >
        {compactLabel}
      </Button>
    </div>
  );
}
