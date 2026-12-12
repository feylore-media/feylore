import styles from "./advanced.module.css";

export function StepList({
  steps,
  currentId,
}: {
  steps: { id: string; label: string; description?: string }[];
  currentId?: string;
}) {
  return (
    <ol className={styles.steps}>
      {steps.map((step, index) => {
        const isCurrent = step.id === currentId;
        return (
          <li
            key={step.id}
            className={styles.step}
            data-current={isCurrent ? "true" : undefined}
            aria-current={isCurrent ? "step" : undefined}
          >
            <span className={styles.stepIndex} aria-hidden="true">
              {index + 1}
            </span>
            <div>
              <div className={styles.stepLabel}>{step.label}</div>
              {step.description ? (
                <p className={styles.stepDescription}>{step.description}</p>
              ) : null}
            </div>
          </li>
        );
      })}
    </ol>
  );
}
