import { useTranslation } from "react-i18next";
import {
  ModuleNavShell,
  type ModuleNavItem,
} from "../../../components/layout/ModuleNavShell";

const SHOW_HEADER_PATHS = [
  "/music",
  "/music/albums",
  "/music/tracks",
  "/music/artists",
  "/music/genres",
  "/music/playlists",
  "/music/history",
] as const;

export function MusicLayout() {
  const { t } = useTranslation("music");

  const items: ModuleNavItem[] = [
    { to: "/music", label: t("home"), end: true },
    { to: "/music/albums", label: t("albums") },
    { to: "/music/tracks", label: t("tracks", { defaultValue: "Tracks" }) },
    { to: "/music/artists", label: t("artists") },
    { to: "/music/playlists", label: t("playlists") },
    { to: "/music/history", label: t("playbackHistory") },
  ];

  return (
    <ModuleNavShell
      title={t("title")}
      ariaLabel={t("title")}
      items={items}
      showHeaderPaths={SHOW_HEADER_PATHS}
    />
  );
}
