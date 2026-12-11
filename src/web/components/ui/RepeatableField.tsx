import { Button } from "../primitives";
import styles from "./forms.module.css";

export function RepeatableField<T>({
  label,
  items,
  onAdd,
  onRemove,
  onMove,
  addLabel = "Add",
  removeLabel = "Remove",
  renderItem,
  className = "",
}: {
  label: string;
  items: T[];
  onAdd: () => void;
  onRemove: (index: number) => void;
  onMove?: (from: number, to: number) => void;
  addLabel?: string;
  removeLabel?: string;
  renderItem: (item: T, index: number) => React.ReactNode;
  className?: string;
}) {
  return (
    <fieldset className={`${styles.repeatable} ${className}`}>
      <legend className={styles.label}>{label}</legend>
      <ul className={styles.repeatableList}>
        {items.map((item, index) => (
          <li key={index} className={styles.repeatableItem}>
            <div className={styles.repeatableContent}>
              {renderItem(item, index)}
            </div>
            <div className={styles.repeatableActions}>
              {onMove ? (
                <>
                  <Button
                    type="button"
                    isDisabled={index === 0}
                    onClick={() => onMove(index, index - 1)}
                    aria-label="Move up"
                  >
                    ↑
                  </Button>
                  <Button
                    type="button"
                    isDisabled={index === items.length - 1}
                    onClick={() => onMove(index, index + 1)}
                    aria-label="Move down"
                  >
                    ↓
                  </Button>
                </>
              ) : null}
              <Button
                type="button"
                onClick={() => onRemove(index)}
                aria-label={`${removeLabel} ${index + 1}`}
              >
                {removeLabel}
              </Button>
            </div>
          </li>
        ))}
      </ul>
      <Button type="button" onClick={onAdd}>
        {addLabel}
      </Button>
    </fieldset>
  );
}
