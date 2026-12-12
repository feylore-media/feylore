import styles from "../animation/falling-leaves.module.css";
import { decorativeSlots } from "./registry";

/**
 * Generalized decorative particle layer. Login leaves are the first consumer;
 * appearance is preserved via the same CSS module and asset contract.
 */
export function DecorativeParticles({
  slot = "login.background",
  paused,
}: {
  slot?: keyof typeof decorativeSlots;
  paused: boolean;
}) {
  const definition = decorativeSlots[slot];
  const count = Math.min(definition.maxParticles, 8);

  return (
    <div
      className={`${styles.layer} decorative-motion`}
      aria-hidden="true"
      data-paused={paused}
      data-slot={slot}
      style={
        {
          "--decorative-particle-asset": `url("${definition.asset}")`,
        } as React.CSSProperties
      }
    >
      {Array.from({ length: count }, (_, index) => (
        <span className={styles.leaf} key={index} />
      ))}
    </div>
  );
}
