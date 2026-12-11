import styles from "./advanced.module.css";

export function ComparisonView({
  leftTitle,
  rightTitle,
  left,
  right,
  differences,
}: {
  leftTitle: string;
  rightTitle: string;
  left: React.ReactNode;
  right: React.ReactNode;
  differences?: { label: string; left: string; right: string }[];
}) {
  return (
    <div className={styles.comparison}>
      <div className={styles.comparisonPane}>
        <h3 className={styles.comparisonTitle}>{leftTitle}</h3>
        {left}
      </div>
      <div className={styles.comparisonPane}>
        <h3 className={styles.comparisonTitle}>{rightTitle}</h3>
        {right}
      </div>
      {differences && differences.length > 0 ? (
        <div className={styles.comparisonDiffs}>
          <h4 className={styles.comparisonTitle}>Differences</h4>
          <ul>
            {differences.map((entry) => (
              <li key={entry.label}>
                <strong>{entry.label}:</strong> {entry.left} → {entry.right}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  );
}
