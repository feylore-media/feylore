import { MotionSurface } from "../motion/MotionSurface";
import styles from "./widget-surface.module.css";

/**
 * Theme-aware widget chrome.
 * Layout engine owns the outer positioning wrapper; motion owns the middle
 * surface; widget content owns the inner rendering.
 */
export function WidgetContainer({
  title,
  editing = false,
  children,
  className = "",
}: {
  title?: string;
  editing?: boolean;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <div
      className={`${styles.container} ${className}`}
      data-editing={editing ? "true" : undefined}
    >
      <MotionSurface effect="lift" className={styles.motionLayer}>
        <div className={styles.content}>
          {title ? <h3 className={styles.title}>{title}</h3> : null}
          {children}
        </div>
      </MotionSurface>
      {editing ? (
        <span className={styles.resizeHandle} aria-hidden="true" />
      ) : null}
    </div>
  );
}
