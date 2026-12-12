import { NavLink } from "react-router";
import styles from "./work-detail.module.css";

export interface WorkDetailTab {
  to: string;
  label: string;
  end?: boolean;
  id?: string;
  "aria-haspopup"?: "dialog" | "menu" | "true" | "false";
}

/** Shared domain Work detail tab strip — keeps clubs CSS out of media detail. */
export function WorkDetailTabNav({
  tabs,
  "aria-label": ariaLabel,
}: {
  tabs: readonly WorkDetailTab[];
  "aria-label": string;
}) {
  return (
    <nav className={styles.tabNav} aria-label={ariaLabel}>
      {tabs.map((tab) => (
        <NavLink
          key={tab.to}
          id={tab.id}
          aria-haspopup={tab["aria-haspopup"]}
          to={tab.to}
          end={tab.end}
          className={({ isActive }) =>
            isActive
              ? `${styles.tabButton} ${styles.tabButtonActive}`
              : styles.tabButton
          }
        >
          {tab.label}
        </NavLink>
      ))}
    </nav>
  );
}
