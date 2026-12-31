import { useTranslation } from "react-i18next";
import type { ClubContext } from "@shared/clubs";
import { Select } from "../../../components/primitives";
import { Tag } from "../../../components/ui";
import { useModules } from "../../modules-context";

const CONTEXT_KEYS: Record<ClubContext, string> = {
  general: "contextGeneral",
  book: "contextBook",
  audiobook: "contextAudiobook",
  video: "contextVideo",
  music: "contextMusic",
  podcast: "contextPodcast",
  ttrpg: "contextTtrpg",
  comics: "contextComics",
};

export function ClubContextBadge({ context }: { context: ClubContext }) {
  const { t } = useTranslation("clubs");
  return <Tag>{t(CONTEXT_KEYS[context])}</Tag>;
}

export function ClubContextSelect({
  value,
  onChange,
  id,
}: {
  value: ClubContext;
  onChange: (value: ClubContext) => void;
  id?: string;
}) {
  const { t } = useTranslation("clubs");
  const { isModuleEnabled } = useModules();
  const contexts: ClubContext[] = [
    "general",
    "book",
    ...(isModuleEnabled("audiobooks") || value === "audiobook"
      ? ["audiobook" as const]
      : []),
    "video",
    ...(isModuleEnabled("music") || value === "music"
      ? ["music" as const]
      : []),
    "podcast",
    ...(isModuleEnabled("ttrpg") || value === "ttrpg"
      ? ["ttrpg" as const]
      : []),
    ...(isModuleEnabled("comics") || value === "comics"
      ? ["comics" as const]
      : []),
  ];
  return (
    <Select
      id={id}
      value={value}
      onChange={(e) => onChange(e.target.value as ClubContext)}
    >
      {contexts.map((ctx) => (
        <option key={ctx} value={ctx}>
          {t(CONTEXT_KEYS[ctx])}
        </option>
      ))}
    </Select>
  );
}
