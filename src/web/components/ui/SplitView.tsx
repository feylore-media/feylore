import styles from "./advanced.module.css";

export function SplitView({
  primary,
  secondary,
  secondaryLabel = "Details",
}: {
  primary: React.ReactNode;
  secondary: React.ReactNode;
  secondaryLabel?: string;
}) {
  return (
    <div className={styles.split}>
      <div className={styles.splitPrimary}>{primary}</div>
      <aside className={styles.splitSecondary} aria-label={secondaryLabel}>
        {secondary}
      </aside>
    </div>
  );
}
