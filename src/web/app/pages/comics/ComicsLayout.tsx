import { NavLink, Outlet, useSearchParams } from "react-router";
import { useTranslation } from "react-i18next";
import styles from "./comics.module.css";

const LINKS = [
  { to: "/comics", key: "home", end: true },
  { to: "/comics/discover", key: "discover", end: true },
  { to: "/comics/library", key: "library", end: false },
  { to: "/comics/library?view=pull-list", key: "pullList", end: false },
  { to: "/comics/series", key: "series", end: false },
  { to: "/comics/story-arcs", key: "storyArcs", end: false },
  { to: "/comics/series?following=true", key: "following", end: false },
] as const;

export function ComicsLayout() {
  const { t } = useTranslation("comics");
  const [searchParams] = useSearchParams();
  const following = searchParams.get("following") === "true";
  return (
    <div className={styles.moduleShell}>
      <nav className={styles.moduleNav} aria-label={t("title")}>
        <span className={styles.moduleTitle}>{t("title")}</span>
        {LINKS.map((link) => (
          <NavLink
            key={link.to}
            to={link.to}
            end={link.end}
            className={({ isActive }) => {
              const isCorrectSeriesView =
                link.key === "pullList"
                  ? searchParams.get("view") === "pull-list"
                  : link.key === "library"
                    ? searchParams.get("view") !== "pull-list"
                    : link.to === "/comics/series"
                      ? !following
                      : link.key === "following"
                        ? following
                        : true;
              return isActive && isCorrectSeriesView
                ? styles.navActive
                : styles.navLink;
            }}
          >
            {t(link.key)}
          </NavLink>
        ))}
      </nav>
      <div className={styles.content}>
        <Outlet />
      </div>
    </div>
  );
}
