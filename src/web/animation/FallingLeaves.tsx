import styles from "./falling-leaves.module.css";

const LEAF_COUNT = 8;

export function FallingLeaves({ paused }: { paused: boolean }) {
  return (
    <div className={styles.layer} aria-hidden="true" data-paused={paused}>
      {Array.from({ length: LEAF_COUNT }, (_, index) => (
        <span className={styles.leaf} key={index} />
      ))}
    </div>
  );
}
