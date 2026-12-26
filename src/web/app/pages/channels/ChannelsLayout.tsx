import { useTranslation } from "react-i18next";
import { ModuleNavShell } from "../../../components/layout/ModuleNavShell";

const SHOW_HEADER_PATHS = [
  "/channels",
  "/channels/guide",
  "/channels/following",
  "/channels/mine",
];

export function ChannelsLayout() {
  const { t } = useTranslation("channels");

  return (
    <ModuleNavShell
      title={t("title")}
      ariaLabel={t("title")}
      showHeaderPaths={SHOW_HEADER_PATHS}
      items={[
        { to: "/channels", label: t("discover"), end: true },
        { to: "/channels/guide", label: t("guide") },
        { to: "/channels/following", label: t("following") },
        { to: "/channels/mine", label: t("myChannels") },
      ]}
    />
  );
}
