import { useTranslation } from "react-i18next";
import { ModuleNavShell } from "../../../components/layout/ModuleNavShell";

const SHOW_HEADER_PATHS = [
  "/tv",
  "/tv/browse",
  "/tv/continue",
  "/tv/recent",
  "/tv/favorites",
  "/tv/live",
  "/tv/history",
];

export function TvLayout() {
  const { t } = useTranslation("tv");

  return (
    <ModuleNavShell
      title={t("title")}
      ariaLabel={t("title")}
      showHeaderPaths={SHOW_HEADER_PATHS}
      items={[
        { to: "/tv", label: t("home"), end: true },
        { to: "/tv/browse", label: t("browse") },
        { to: "/tv/live", label: t("live") },
        { to: "/tv/history", label: t("playbackHistory") },
      ]}
    />
  );
}
