export const PEOPLE_MEDIA_FILTERS = [
  "book",
  "audiobook",
  "comic",
  "movie",
  "tvShow",
  "music",
  "podcast",
  "live_tv",
] as const;

export type PeopleMediaFilter = (typeof PEOPLE_MEDIA_FILTERS)[number];

export const ROLE_CATEGORIES = [
  "author",
  "co_author",
  "editor",
  "illustrator",
  "translator",
  "narrator",
  "performer",
  "writer",
  "artist",
  "penciller",
  "inker",
  "colorist",
  "letterer",
  "cover_artist",
  "creator",
  "actor",
  "voice_actor",
  "guest_actor",
  "director",
  "producer",
  "composer",
  "primary_artist",
  "featured_artist",
  "vocalist",
  "musician",
  "songwriter",
  "host",
  "co_host",
  "guest",
  "presenter",
  "commentator",
  "cast",
  "crew",
  "contributor",
] as const;

export type RoleCategory = (typeof ROLE_CATEGORIES)[number];

export const VIDEO_CREDIT_GROUPS = [
  "principal_cast",
  "all_cast",
  "directors_creators",
  "writers",
  "production",
  "music",
  "technical_crew",
] as const;

export type VideoCreditGroup = (typeof VIDEO_CREDIT_GROUPS)[number];

export const MODULE_ROLE_OPTIONS: Record<
  PeopleMediaFilter,
  readonly RoleCategory[]
> = {
  book: [
    "author",
    "co_author",
    "editor",
    "illustrator",
    "translator",
    "contributor",
  ],
  audiobook: ["narrator", "author", "performer", "translator"],
  comic: [
    "writer",
    "artist",
    "penciller",
    "inker",
    "colorist",
    "letterer",
    "cover_artist",
    "editor",
    "translator",
    "creator",
  ],
  movie: [
    "actor",
    "voice_actor",
    "director",
    "writer",
    "producer",
    "composer",
    "crew",
  ],
  tvShow: [
    "actor",
    "guest_actor",
    "creator",
    "director",
    "writer",
    "producer",
    "crew",
  ],
  music: [
    "primary_artist",
    "featured_artist",
    "vocalist",
    "musician",
    "composer",
    "producer",
    "songwriter",
  ],
  podcast: ["host", "co_host", "guest", "producer", "narrator"],
  live_tv: ["presenter", "host", "commentator", "cast"],
};

export interface NormalizedCreditClassification {
  roleCategory: RoleCategory;
  creditGroup: string | null;
  isPrincipal: boolean;
}

const ROLE_ALIASES: Record<string, RoleCategory> = {
  author: "author",
  "co-author": "co_author",
  coauthor: "co_author",
  editor: "editor",
  illustrator: "illustrator",
  translator: "translator",
  narrator: "narrator",
  performer: "performer",
  writer: "writer",
  screenplay: "writer",
  story: "writer",
  teleplay: "writer",
  artist: "artist",
  "primary artist": "primary_artist",
  "featured artist": "featured_artist",
  penciller: "penciller",
  penciler: "penciller",
  inker: "inker",
  colorist: "colorist",
  colourist: "colorist",
  letterer: "letterer",
  "cover artist": "cover_artist",
  coverartist: "cover_artist",
  cover: "cover_artist",
  creator: "creator",
  "created by": "creator",
  showrunner: "creator",
  actor: "actor",
  cast: "actor",
  starring: "actor",
  "voice actor": "voice_actor",
  voice: "voice_actor",
  "guest actor": "guest_actor",
  "guest star": "guest_actor",
  director: "director",
  producer: "producer",
  "executive producer": "producer",
  "co-producer": "producer",
  "associate producer": "producer",
  composer: "composer",
  "original music composer": "composer",
  music: "composer",
  vocalist: "vocalist",
  musician: "musician",
  songwriter: "songwriter",
  host: "host",
  "co-host": "co_host",
  cohost: "co_host",
  guest: "guest",
  presenter: "presenter",
  commentator: "commentator",
  contributor: "contributor",
  crew: "crew",
};

const TECHNICAL_DEPARTMENTS = new Set([
  "camera",
  "lighting",
  "editing",
  "sound",
  "art",
  "costume & make-up",
  "visual effects",
  "crew",
]);

export function normalizeRoleCategory(
  rawRole: string,
  targetType?: string,
): RoleCategory {
  const cleaned = rawRole.trim().toLowerCase().replace(/_/g, " ");
  const direct = ROLE_ALIASES[cleaned];
  if (direct) {
    if (direct === "actor" && targetType === "podcast") return "cast";
    if (
      direct === "artist" &&
      (targetType === "album" || targetType === "track")
    ) {
      return "primary_artist";
    }
    return direct;
  }

  if (cleaned.includes("voice")) return "voice_actor";
  if (
    cleaned.includes("guest") &&
    (targetType === "tvShow" || targetType === "movie")
  ) {
    return "guest_actor";
  }
  if (cleaned.includes("director")) return "director";
  if (cleaned.includes("writer") || cleaned.includes("screenplay"))
    return "writer";
  if (cleaned.includes("producer")) return "producer";
  if (cleaned.includes("composer") || cleaned.includes("score"))
    return "composer";
  if (cleaned.includes("narrator")) return "narrator";
  if (cleaned.includes("illustrator")) return "illustrator";
  if (cleaned.includes("translator")) return "translator";
  if (cleaned.includes("editor")) return "editor";
  if (cleaned.includes("host")) return "host";

  if (targetType === "movie" || targetType === "tvShow") return "crew";
  if (targetType === "album" || targetType === "track") return "musician";
  return "contributor";
}

export function classifyCredit(input: {
  role: string;
  targetType: string;
  department?: string | null;
  sortOrder?: number;
}): NormalizedCreditClassification {
  const roleCategory = normalizeRoleCategory(input.role, input.targetType);
  const sortOrder = input.sortOrder ?? 0;
  const dept = input.department?.trim().toLowerCase() ?? "";

  if (input.targetType === "movie" || input.targetType === "tvShow") {
    if (
      roleCategory === "actor" ||
      roleCategory === "voice_actor" ||
      roleCategory === "guest_actor" ||
      roleCategory === "cast"
    ) {
      const isPrincipal = sortOrder < 8 && roleCategory !== "guest_actor";
      return {
        roleCategory,
        creditGroup: isPrincipal ? "principal_cast" : "all_cast",
        isPrincipal,
      };
    }
    if (roleCategory === "director" || roleCategory === "creator") {
      return {
        roleCategory,
        creditGroup: "directors_creators",
        isPrincipal: true,
      };
    }
    if (roleCategory === "writer") {
      return {
        roleCategory,
        creditGroup: "writers",
        isPrincipal: sortOrder < 5,
      };
    }
    if (roleCategory === "producer") {
      return { roleCategory, creditGroup: "production", isPrincipal: false };
    }
    if (roleCategory === "composer" || dept === "sound") {
      return { roleCategory, creditGroup: "music", isPrincipal: false };
    }
    if (roleCategory === "crew" || TECHNICAL_DEPARTMENTS.has(dept)) {
      return {
        roleCategory,
        creditGroup: "technical_crew",
        isPrincipal: false,
      };
    }
    return { roleCategory, creditGroup: "technical_crew", isPrincipal: false };
  }

  if (input.targetType === "book") {
    return {
      roleCategory,
      creditGroup: "author_editorial",
      isPrincipal: roleCategory === "author" || roleCategory === "co_author",
    };
  }
  if (input.targetType === "audiobook") {
    return {
      roleCategory,
      creditGroup: "narration_audio",
      isPrincipal: roleCategory === "narrator" || roleCategory === "author",
    };
  }
  if (input.targetType === "comic") {
    return {
      roleCategory,
      creditGroup: "comic_creative",
      isPrincipal:
        roleCategory === "writer" ||
        roleCategory === "artist" ||
        roleCategory === "penciller" ||
        roleCategory === "creator",
    };
  }
  if (input.targetType === "album" || input.targetType === "track") {
    return {
      roleCategory,
      creditGroup: "music_artist",
      isPrincipal:
        roleCategory === "primary_artist" || roleCategory === "vocalist",
    };
  }
  if (input.targetType === "podcast") {
    return {
      roleCategory,
      creditGroup: "podcast_talent",
      isPrincipal: roleCategory === "host" || roleCategory === "co_host",
    };
  }
  return { roleCategory, creditGroup: null, isPrincipal: false };
}

/**
 * Deterministic mapping from a targetType + roleCategory to a concise human-readable
 * label for global People cards and profile headers.
 */
export function roleCategoryLabel(category: string): string {
  switch (category) {
    case "author":
    case "co_author":
      return "Author";
    case "narrator":
      return "Narrator";
    case "illustrator":
      return "Illustrator";
    case "translator":
      return "Translator";
    case "editor":
      return "Editor";
    case "writer":
      return "Writer";
    case "artist":
    case "penciller":
    case "inker":
    case "colorist":
    case "letterer":
    case "cover_artist":
      return "Comic Artist";
    case "creator":
      return "Creator";
    case "actor":
    case "guest_actor":
      return "Actor";
    case "voice_actor":
      return "Voice Actor";
    case "director":
      return "Director";
    case "producer":
      return "Producer";
    case "composer":
      return "Composer";
    case "primary_artist":
    case "featured_artist":
    case "vocalist":
    case "musician":
      return "Musician";
    case "songwriter":
      return "Songwriter";
    case "host":
    case "co_host":
      return "Host";
    case "guest":
      return "Podcast Guest";
    case "presenter":
      return "Presenter";
    case "commentator":
      return "Commentator";
    case "crew":
      return "Crew";
    default:
      return "Contributor";
  }
}

export function mediaFilterToTargetTypes(filter: PeopleMediaFilter): string[] {
  switch (filter) {
    case "music":
      return ["album", "track"];
    default:
      return [filter];
  }
}
