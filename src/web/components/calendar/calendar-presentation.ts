import type { Icon as SolarIconComponent } from "@solar-icons/react/lib/types";
import { BookIcon } from "@solar-icons/react/outline/book";
import { Book2Icon } from "@solar-icons/react/outline/book-2";
import { CalendarMinimalisticIcon } from "@solar-icons/react/outline/calendar-minimalistic";
import { HeadphonesRoundIcon } from "@solar-icons/react/outline/headphones-round";
import { MusicNoteIcon } from "@solar-icons/react/outline/music-note";
import { PodcastIcon } from "@solar-icons/react/outline/podcast";
import { StarIcon } from "@solar-icons/react/outline/star";
import { TargetIcon } from "@solar-icons/react/outline/target";
import { TvIcon } from "@solar-icons/react/outline/tv";
import { UsersGroupRoundedIcon } from "@solar-icons/react/outline/users-group-rounded";
import { VideoFrameIcon } from "@solar-icons/react/outline/video-frame";
import type { CalendarDomain, UpcomingEvent } from "@shared/upcoming";
import { eventSortKey } from "@shared/upcoming";

export const CALENDAR_ACTIVITY_DOMAINS: readonly CalendarDomain[] = [
  "personal",
  "club",
  "goal",
  "challenge",
];

export const CALENDAR_MEDIA_DOMAINS: readonly CalendarDomain[] = [
  "book",
  "audiobook",
  "music",
  "movie",
  "tv",
  "podcast",
  "comic",
];

export type EventCategoryTone =
  | "personal"
  | "social"
  | "club"
  | "deadline"
  | "wishlist"
  | "release"
  | "programming";

const DOMAIN_ICONS: Record<CalendarDomain, SolarIconComponent> = {
  book: BookIcon,
  audiobook: HeadphonesRoundIcon,
  music: MusicNoteIcon,
  movie: VideoFrameIcon,
  tv: TvIcon,
  podcast: PodcastIcon,
  comic: Book2Icon,
  club: UsersGroupRoundedIcon,
  goal: TargetIcon,
  challenge: StarIcon,
  personal: CalendarMinimalisticIcon,
  ttrpg: Book2Icon,
};

export function domainIcon(domain: CalendarDomain): SolarIconComponent {
  return DOMAIN_ICONS[domain] ?? CalendarMinimalisticIcon;
}

/**
 * Default visual priority (1 = highest prominence, 7 = lowest):
 * 1. Personal commitments and explicitly scheduled reminders
 * 2. Social activities, invitations and watch parties
 * 3. Club meetings and scheduled activities
 * 4. Goal and Challenge deadlines
 * 5. Explicitly anticipated or wishlisted releases
 * 6. Followed releases
 * 7. Routine programming
 */
export function eventPriority(event: UpcomingEvent): number {
  const hasReminder =
    event.reasons.includes("pinned") || event.reasons.includes("personal");
  if (event.domain === "personal" || event.kind === "personal" || hasReminder) {
    return 1;
  }
  if (event.kind === "watch_party" || event.reasons.includes("social")) {
    return 2;
  }
  if (event.domain === "club" || event.reasons.includes("club")) {
    return 3;
  }
  if (event.domain === "goal" || event.domain === "challenge") {
    return 4;
  }
  if (event.reasons.includes("wishlist")) {
    return 5;
  }
  if (event.kind === "channel_event") {
    return 7;
  }
  return 6;
}

export function eventCategoryTone(event: UpcomingEvent): EventCategoryTone {
  switch (eventPriority(event)) {
    case 1:
      return "personal";
    case 2:
      return "social";
    case 3:
      return "club";
    case 4:
      return "deadline";
    case 5:
      return "wishlist";
    case 7:
      return "programming";
    default:
      return "release";
  }
}

export function sortEventsByPriority(
  events: readonly UpcomingEvent[],
): UpcomingEvent[] {
  return [...events].sort((a, b) => {
    const pa = eventPriority(a);
    const pb = eventPriority(b);
    if (pa !== pb) return pa - pb;
    const ka = eventSortKey(a);
    const kb = eventSortKey(b);
    return ka < kb ? -1 : ka > kb ? 1 : 0;
  });
}
