import styles from "./widget-surface.module.css";

/**
 * Shared widget surface shell. React Grid Layout mounts inside during Wave 4;
 * this component owns editing mode chrome and Feylore layout contract boundaries.
 */
export function WidgetSurface({
  editing = false,
  toolbar,
  children,
  className = "",
  "aria-label": ariaLabel = "Widget layout",
}: {
  editing?: boolean;
  toolbar?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
  "aria-label"?: string;
}) {
  return (
    <section
      className={`${styles.surface} ${className}`}
      data-editing={editing ? "true" : undefined}
      aria-label={ariaLabel}
    >
      {toolbar ? <div className={styles.toolbar}>{toolbar}</div> : null}
      {children}
    </section>
  );
}
