import { Icon } from "../icons/Icon";
import { UiCloseIcon } from "../icons/ui-icons";
import styles from "./toast.module.css";

export interface ToastItem {
  id: string;
  title: string;
  description?: string;
  tone?: "info" | "success" | "warning" | "danger";
}

/**
 * Shared accessible toast / feedback region following DESIGN.md floating surface
 * and motion-profile rules.
 */
export function ToastRegion({
  items,
  onDismiss,
  ariaLabel = "Notifications",
}: {
  items: readonly ToastItem[];
  onDismiss: (id: string) => void;
  ariaLabel?: string;
}) {
  if (items.length === 0) return null;

  return (
    <div
      className={styles.region}
      role="region"
      aria-label={ariaLabel}
      aria-live="polite"
    >
      {items.map((item) => (
        <div
          key={item.id}
          className={styles.toast}
          data-tone={item.tone ?? "info"}
          role="status"
        >
          <div className={styles.body}>
            <strong className={styles.title}>{item.title}</strong>
            {item.description ? (
              <p className={styles.description}>{item.description}</p>
            ) : null}
          </div>
          <button
            type="button"
            className={styles.close}
            onClick={() => onDismiss(item.id)}
            aria-label={`Dismiss ${item.title}`}
          >
            <Icon icon={UiCloseIcon} size="sm" />
          </button>
        </div>
      ))}
    </div>
  );
}
