import type { ReactNode } from "react";
import styles from "./work-detail.module.css";

/** Shared composition; each domain supplies its own identity, metadata and actions. */
export function WorkIdentity({
  artwork,
  children,
  className,
  artworkClassName,
  bodyClassName,
}: {
  artwork: ReactNode;
  children: ReactNode;
  className?: string;
  artworkClassName?: string;
  bodyClassName?: string;
}) {
  return (
    <header className={className ?? styles.identityBlock}>
      <div className={artworkClassName ?? styles.identityCover}>{artwork}</div>
      <div className={bodyClassName ?? styles.identityBody}>{children}</div>
    </header>
  );
}
