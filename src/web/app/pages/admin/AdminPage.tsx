import { Link, useLocation } from "react-router";
import { ADMIN_NAV_GROUPS } from "@shared/admin-sections";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import styles from "./admin-page.module.css";

export function AdminPage({
  title,
  description,
  children,
}: {
  title: string;
  description?: string;
  children?: ReactNode;
}) {
  const { t } = useTranslation("admin");
  const location = useLocation();
  const group = ADMIN_NAV_GROUPS.find((g) =>
    g.items.some(
      (item) =>
        item.path !== "/admin" &&
        (location.pathname === item.path ||
          location.pathname.startsWith(item.path + "/")),
    ),
  );
  const parent = group?.items.find((item) =>
    location.pathname.startsWith(item.path + "/"),
  );
  return (
    <div className={styles.page}>
      <nav aria-label={t("waveA.breadcrumb")} className={styles.breadcrumb}>
        <Link to="/admin">{t("waveA.administration")}</Link>
        {group && <span> / {t(group.labelKey)}</span>}
        {parent && (
          <>
            <span> / </span>
            <Link to={parent.path + location.search}>{t(parent.navKey)}</Link>
          </>
        )}
        <span aria-current="page"> / {title}</span>
      </nav>
      <header className={styles.header}>
        <h2 className={styles.title}>{title}</h2>
        {description && <p className={styles.description}>{description}</p>}
      </header>
      {children}
    </div>
  );
}

export function AdminPlaceholder({
  title,
  description,
}: {
  title: string;
  description: string;
}) {
  const { t } = useTranslation("admin");
  return (
    <AdminPage title={title} description={description}>
      <div className={styles.placeholder}>
        <p className={styles.placeholderLabel}>{t("comingSoon")}</p>
        <p className={styles.placeholderDetail}>{t("comingSoonDetail")}</p>
      </div>
    </AdminPage>
  );
}
