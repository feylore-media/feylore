import { useTranslation } from "react-i18next";
import { ModuleNavShell } from "../../../components/layout/ModuleNavShell";

const SHOW_HEADER_PATHS = [
  "/movies",
  "/movies/browse",
  "/movies/continue",
  "/movies/recent",
  "/movies/favorites",
  "/movies/collections",
  "/movies/genres",
  "/movies/history",
];

export function MoviesLayout() {
  const { t } = useTranslation("movies");

  return (
    <ModuleNavShell
      title={t("title")}
      ariaLabel={t("title")}
      showHeaderPaths={SHOW_HEADER_PATHS}
      items={[
        { to: "/movies", label: t("home"), end: true },
        { to: "/movies/browse", label: t("browse") },
        { to: "/movies/collections", label: t("collections") },
        { to: "/movies/history", label: t("playbackHistory") },
      ]}
    />
  );
}
