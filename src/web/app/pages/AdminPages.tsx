import { NavLink, Outlet, useLocation } from "react-router";
import { useTranslation } from "react-i18next";
import { Suspense, useEffect, useState } from "react";
import { filterAdminNavGroups } from "@shared/admin-sections";
import { useAuth } from "../auth-context";
import { AdminNavIcon } from "../../components/icons/AdminNavIcon";
import { LoadingState } from "../../components/states";
import styles from "./pages.module.css";

function useVisibleAdminNavGroups() {
  const { user } = useAuth();
  return filterAdminNavGroups(user?.permissions ?? []);
}

export function AdminLayout() {
  const { t } = useTranslation("admin");
  const { user } = useAuth();
  const groups = useVisibleAdminNavGroups();
  const location = useLocation();
  const [drawerOpen, setDrawerOpen] = useState(false);
  const storageKey = user?.id
    ? `feylore.admin.groups.user.${user.id}`
    : "feylore.admin.groups";
  const [expanded, setExpanded] = useState<Record<string, boolean>>(() => {
    try {
      return JSON.parse(
        localStorage.getItem(storageKey) ??
          localStorage.getItem("feylore.admin.groups") ??
          "{}",
      );
    } catch {
      return {};
    }
  });
  useEffect(() => {
    setDrawerOpen(false);
  }, [location.pathname]);
  function toggleGroup(id: string) {
    setExpanded((current) => {
      const next = { ...current, [id]: current[id] === false };
      try {
        localStorage.setItem(storageKey, JSON.stringify(next));
      } catch {
        // Storage unavailable
      }
      return next;
    });
  }

  return (
    <div className={styles.adminShell}>
      <button
        type="button"
        className={styles.adminDrawerToggle}
        aria-expanded={drawerOpen}
        aria-controls="admin-navigation"
        onClick={() => setDrawerOpen(!drawerOpen)}
      >
        {t("title")}
      </button>
      <nav
        id="admin-navigation"
        className={`${styles.adminSidebar} ${drawerOpen ? styles.adminSidebarOpen : ""}`}
        aria-label={t("title")}
      >
        <div className={styles.adminSidebarTitle}>{t("title")}</div>
        {groups.map((group) => (
          <div key={group.id} className={styles.adminNavGroup}>
            <button
              type="button"
              className={styles.adminNavGroupLabel}
              aria-expanded={
                expanded[group.id] !== false ||
                group.items.some(
                  (item) =>
                    location.pathname === item.path ||
                    (item.path !== "/admin" &&
                      location.pathname.startsWith(item.path + "/")),
                )
              }
              aria-controls={`admin-group-${group.id}`}
              onClick={() => toggleGroup(group.id)}
            >
              {t(group.labelKey)}
            </button>
            <div
              id={`admin-group-${group.id}`}
              hidden={
                expanded[group.id] === false &&
                !group.items.some(
                  (item) =>
                    location.pathname === item.path ||
                    (item.path !== "/admin" &&
                      location.pathname.startsWith(item.path + "/")),
                )
              }
            >
              {group.items.map((item) => (
                <NavLink
                  key={item.id}
                  to={item.path}
                  end={item.path === "/admin"}
                  className={({ isActive }) =>
                    isActive
                      ? `${styles.adminNavLink} ${styles.adminNavActive}`
                      : styles.adminNavLink
                  }
                >
                  <span className={styles.adminNavIcon} aria-hidden>
                    <AdminNavIcon name={item.icon} />
                  </span>
                  <span>{t(item.navKey)}</span>
                </NavLink>
              ))}
            </div>
          </div>
        ))}
      </nav>
      <div className={styles.adminContent}>
        <Suspense fallback={<LoadingState />}>
          <Outlet />
        </Suspense>
      </div>
    </div>
  );
}

export function AdminDashboardPage() {
  const { t } = useTranslation("admin");
  return (
    <div>
      <h2 className={styles.adminPageTitle}>{t("dashboardTitle")}</h2>
      <p className={styles.adminPageDescription}>{t("dashboardDescription")}</p>
      <div className={styles.adminComingSoon}>
        <p className={styles.adminComingSoonLabel}>{t("comingSoon")}</p>
        <p className={styles.adminComingSoonDetail}>{t("comingSoonDetail")}</p>
      </div>
    </div>
  );
}

export function AdminStatusPage() {
  const { t } = useTranslation("admin");
  return (
    <div>
      <h2 className={styles.adminPageTitle}>{t("statusTitle")}</h2>
      <p className={styles.adminPageDescription}>{t("statusDescription")}</p>
      <div className={styles.adminComingSoon}>
        <p className={styles.adminComingSoonLabel}>{t("comingSoon")}</p>
        <p className={styles.adminComingSoonDetail}>{t("comingSoonDetail")}</p>
      </div>
    </div>
  );
}

export function AdminConversionPage() {
  const { t } = useTranslation("admin");
  return (
    <div>
      <h2 className={styles.adminPageTitle}>{t("conversionTitle")}</h2>
      <p className={styles.adminPageDescription}>
        {t("conversionDescription")}
      </p>
      <div className={styles.adminComingSoon}>
        <p className={styles.adminComingSoonLabel}>{t("comingSoon")}</p>
        <p className={styles.adminComingSoonDetail}>{t("comingSoonDetail")}</p>
      </div>
    </div>
  );
}

export function AdminDestinationPlaceholder({
  destinationKey,
}: {
  destinationKey: string;
}) {
  const { t } = useTranslation("admin");
  return (
    <div>
      <h2 className={styles.adminPageTitle}>{t(`${destinationKey}Title`)}</h2>
      <p className={styles.adminPageDescription}>
        {t(`${destinationKey}Description`)}
      </p>
      <div className={styles.adminComingSoon}>
        <p className={styles.adminComingSoonLabel}>{t("comingSoon")}</p>
        <p className={styles.adminComingSoonDetail}>{t("comingSoonDetail")}</p>
      </div>
    </div>
  );
}
