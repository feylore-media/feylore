import { NavLink, Outlet, useLocation } from "react-router";
import styles from "./module-nav.module.css";

export interface ModuleNavItem {
  to: string;
  label: string;
  end?: boolean;
}

interface ModuleNavShellProps {
  title: string;
  ariaLabel: string;
  items: readonly ModuleNavItem[];
  /**
   * Top-level routes that display the horizontal module navigation header.
   * Deep detail pages omit the module header so artwork and breadcrumbs lead.
   */
  showHeaderPaths: readonly string[];
}

export function ModuleNavShell({
  title,
  ariaLabel,
  items,
  showHeaderPaths,
}: ModuleNavShellProps) {
  const { pathname } = useLocation();
  const normalized = pathname.replace(/\/+$/, "") || "/";
  const showHeader = showHeaderPaths.includes(normalized);

  return (
    <div className={styles.shell}>
      {showHeader && (
        <header className={styles.header}>
          <h1 className={styles.title}>{title}</h1>
          <nav className={styles.tabs} aria-label={ariaLabel}>
            {items.map((item) => (
              <NavLink
                key={item.to}
                to={item.to}
                end={item.end}
                className={({ isActive }) =>
                  `${styles.tab} ${isActive ? styles.tabActive : ""}`
                }
              >
                {item.label}
              </NavLink>
            ))}
          </nav>
        </header>
      )}
      <div className={styles.content}>
        <Outlet />
      </div>
    </div>
  );
}
