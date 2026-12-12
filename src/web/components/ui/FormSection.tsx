import styles from "./forms.module.css";

export function FormSection({
  title,
  description,
  children,
  className = "",
  collapsible = false,
  defaultOpen = true,
}: {
  title: string;
  description?: string;
  children: React.ReactNode;
  className?: string;
  collapsible?: boolean;
  defaultOpen?: boolean;
}) {
  if (!collapsible) {
    return (
      <section className={`${styles.section} ${className}`}>
        <header className={styles.sectionHeader}>
          <h3 className={styles.sectionTitle}>{title}</h3>
          {description ? <p className={styles.hint}>{description}</p> : null}
        </header>
        <div className={styles.sectionBody}>{children}</div>
      </section>
    );
  }

  return (
    <details
      className={`${styles.section} ${className}`}
      open={defaultOpen || undefined}
    >
      <summary className={styles.sectionSummary}>
        <span className={styles.sectionTitle}>{title}</span>
        {description ? (
          <span className={styles.hint}>{description}</span>
        ) : null}
      </summary>
      <div className={styles.sectionBody}>{children}</div>
    </details>
  );
}
