import { Icon, type IconSize } from "../icons/Icon";
import { NAV_ICONS, type NavIconName } from "../icons/icon-registry";

const DOMAIN_ICON_MAP: Record<string, NavIconName> = {
  book: "books",
  books: "books",
  comic: "comics",
  comics: "comics",
  audiobook: "audiobooks",
  audiobooks: "audiobooks",
  podcast: "podcasts",
  podcasts: "podcasts",
  album: "music",
  track: "music",
  music: "music",
  movie: "movies",
  movies: "movies",
  show: "tv",
  episode: "tv",
  tv: "tv",
};

export function MediaTypeIcon({
  subjectType,
  size = "sm",
  label,
}: {
  subjectType?: string | null;
  size?: IconSize;
  label?: string;
}) {
  const key = subjectType ? (DOMAIN_ICON_MAP[subjectType] ?? "books") : "books";
  const pair = NAV_ICONS[key];
  return (
    <Icon
      icon={pair.outline}
      size={size}
      aria-label={label ?? subjectType ?? undefined}
    />
  );
}
