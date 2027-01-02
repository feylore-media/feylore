import { Link } from "react-router";
import { useAuth } from "../../app/auth-context";
import styles from "../../app/pages/stats/stats.module.css";

export type StatsShellTab = "stats" | "goals" | "challenges" | "achievements";

/**
 * D-9 Shared 4-tab navigation shell linking Stats/Overview, Goals, Challenges,
 * and Achievements while preserving independent, directly addressable URLs.
 */
export function StatsNavShell({
  active,
  statsHandle,
}: {
  active: StatsShellTab;
  statsHandle?: string | null;
}) {
  const { user } = useAuth();
  const handle = statsHandle ?? user?.profileHandle ?? user?.id;
  const statsHref = handle
    ? `/u/${encodeURIComponent(handle)}/stats`
    : "/stats";

  const tabs: Array<{ id: StatsShellTab; label: string; to: string }> = [
    { id: "stats", label: "Stats / Overview", to: statsHref },
    { id: "goals", label: "Goals", to: "/goals" },
    { id: "challenges", label: "Challenges", to: "/challenges" },
    { id: "achievements", label: "Achievements", to: "/achievements" },
  ];

  return (
    <nav aria-label="Personal library progress" className={styles.shellTabs}>
      {tabs.map((tab) => (
        <Link
          key={tab.id}
          to={tab.to}
          aria-current={active === tab.id ? "page" : undefined}
          className={styles.shellTab}
        >
          {tab.label}
        </Link>
      ))}
    </nav>
  );
}
