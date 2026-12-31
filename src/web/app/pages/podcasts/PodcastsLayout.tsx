import { useTranslation } from "react-i18next";
import {
  ModuleNavShell,
  type ModuleNavItem,
} from "../../../components/layout/ModuleNavShell";

const SHOW_HEADER_PATHS = [
  "/podcasts",
  "/podcasts/inbox",
  "/podcasts/shows",
  "/podcasts/discover",
  "/podcasts/downloads",
  "/podcasts/history",
] as const;

export function PodcastsLayout() {
  const { t } = useTranslation("podcasts");

  const items: ModuleNavItem[] = [
    { to: "/podcasts", label: t("home", { defaultValue: "Home" }), end: true },
    { to: "/podcasts/inbox", label: t("inbox", { defaultValue: "Inbox" }) },
    { to: "/podcasts/shows", label: t("shows", { defaultValue: "Shows" }) },
    { to: "/podcasts/discover", label: "Discover" },
    {
      to: "/podcasts/downloads",
      label: t("downloads", { defaultValue: "Downloads" }),
    },
    {
      to: "/podcasts/history",
      label: t("history", { defaultValue: "History" }),
    },
  ];

  return (
    <ModuleNavShell
      title={t("title", { defaultValue: "Podcasts" })}
      ariaLabel={t("title", { defaultValue: "Podcasts" })}
      items={items}
      showHeaderPaths={SHOW_HEADER_PATHS}
    />
  );
}
