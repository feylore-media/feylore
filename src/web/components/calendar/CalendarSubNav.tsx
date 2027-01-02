import { NavLink } from "react-router";
import styles from "./calendar.module.css";

const TABS = [
  { to: "/calendar", label: "Calendar", end: true },
  { to: "/upcoming", label: "Upcoming", end: false },
  { to: "/wishlist", label: "Wishlist", end: false },
  { to: "/calendar/following", label: "Following", end: false },
] as const;

export function CalendarSubNav() {
  return (
    <nav className={styles.subNav} aria-label="Calendar sections">
      {TABS.map((tab) => (
        <NavLink
          key={tab.to}
          to={tab.to}
          end={tab.end}
          className={({ isActive }) =>
            `${styles.subNavLink} ${isActive ? styles.subNavLinkActive : ""}`
          }
        >
          {tab.label}
        </NavLink>
      ))}
    </nav>
  );
}
