import { NavLink, Outlet } from "react-router";
import { useTranslation } from "react-i18next";
import styles from "../../../components/books/books.module.css";

const SUBNAV = [
  { to: "/books", end: true, key: "home", fallback: "Home" },
  { to: "/books/library", key: "library", fallback: "Library" },
  { to: "/books/continue", key: "continue", fallback: "Continue Reading" },
  { to: "/books/recent", key: "recent", fallback: "Recently Added" },
  { to: "/books/favorites", key: "favorites", fallback: "Favorites" },
  { to: "/books/authors", key: "authors", fallback: "Authors" },
  { to: "/books/series", key: "series", fallback: "Series" },
  { to: "/books/genres", key: "genres", fallback: "Genres" },
] as const;

export function BooksLayout() {
  const { t } = useTranslation("books");

  return (
    <div className={styles.moduleShell}>
      <nav className={styles.moduleSidebar} aria-label={t("title")}>
        <div className={styles.moduleSidebarTitle}>{t("title")}</div>
        {SUBNAV.map((link) => (
          <NavLink
            key={link.to}
            to={link.to}
            end={"end" in link ? link.end : false}
            className={({ isActive }) =>
              isActive ? styles.moduleSubnavActive : undefined
            }
          >
            {t(link.key, { defaultValue: link.fallback })}
          </NavLink>
        ))}
      </nav>
      <div className={styles.moduleContent}>
        <Outlet />
      </div>
    </div>
  );
}
