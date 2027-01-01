import type { NavIconName } from "../../../components/icons/icon-registry";

export type ReferenceMediaKind =
  "book" | "tv" | "audiobook" | "music" | "comic";

export type ArtworkSource =
  | { kind: "image"; src: string }
  | {
      kind: "typographic";
      bg: string;
      ink: string;
      accent: string;
      publisher: string;
    }
  | { kind: "missing" };

export interface ReferenceMediaItem {
  id: string;
  title: string;
  creator: string;
  kind: ReferenceMediaKind;
  navIcon: NavIconName;
  aspect: "portrait" | "square";
  progress?: number;
  progressLabel?: string;
  resumeAction?: string;
  formatLabel: string;
  year: number;
  rating?: number;
  genres: string[];
  offline?: boolean;
  favorited?: boolean;
  finished?: boolean;
  series?: string;
  rationale?: string;
  artwork: ArtworkSource;
}

export const REFERENCE_MEDIA: ReferenceMediaItem[] = [
  {
    id: "priory",
    title: "The Priory of the Orange Tree",
    creator: "Samantha Shannon",
    kind: "book",
    navIcon: "books",
    aspect: "portrait",
    progress: 0.62,
    progressLabel: "Ch. 14 · 62%",
    resumeAction: "Resume reading",
    formatLabel: "EPUB 3.4",
    year: 2019,
    rating: 5,
    genres: ["Fantasy", "Epic"],
    offline: true,
    favorited: true,
    series: "The Roots of Chaos · #1",
    artwork: { kind: "image", src: "/dev/reference-covers/fantasy-novel.jpg" },
  },
  {
    id: "arcane",
    title: "Arcane",
    creator: "Fortiche · Riot",
    kind: "tv",
    navIcon: "tv",
    aspect: "portrait",
    progress: 0.56,
    progressLabel: "S1 · E5 · 18m left",
    resumeAction: "Resume episode",
    formatLabel: "4K HDR",
    year: 2021,
    rating: 5,
    genres: ["Animation", "Sci-Fi"],
    favorited: true,
    artwork: { kind: "image", src: "/dev/reference-covers/scifi-series.jpg" },
  },
  {
    id: "dune",
    title: "Dune",
    creator: "Frank Herbert · Simon Vance",
    kind: "audiobook",
    navIcon: "audiobooks",
    aspect: "square",
    progress: 0.78,
    progressLabel: "4h 12m left",
    resumeAction: "Resume listening",
    formatLabel: "M4B · Chapters",
    year: 1965,
    rating: 5,
    genres: ["Sci-Fi", "Classic"],
    offline: true,
    series: "Dune Chronicles · #1",
    artwork: {
      kind: "image",
      src: "/dev/reference-covers/desert-audiobook.jpg",
    },
  },
  {
    id: "psalm",
    title: "A Psalm for the Wild-Built",
    creator: "Becky Chambers",
    kind: "book",
    navIcon: "books",
    aspect: "portrait",
    progress: 0.31,
    progressLabel: "Ch. 3 · 31%",
    resumeAction: "Resume reading",
    formatLabel: "EPUB 3.4",
    year: 2021,
    rating: 5,
    genres: ["Sci-Fi", "Cozy"],
    offline: true,
    favorited: true,
    series: "Monk & Robot · #1",
    artwork: { kind: "image", src: "/dev/reference-covers/botanical-book.jpg" },
  },
  {
    id: "eden",
    title: "Take Me Back to Eden",
    creator: "Sleep Token",
    kind: "music",
    navIcon: "music",
    aspect: "square",
    progressLabel: "Track 4 · Granite",
    resumeAction: "Resume album",
    formatLabel: "FLAC 24-bit",
    year: 2023,
    rating: 5,
    genres: ["Progressive", "Alternative"],
    offline: true,
    favorited: true,
    artwork: { kind: "image", src: "/dev/reference-covers/lunar-album.jpg" },
  },
  {
    id: "crimson-spire",
    title: "Cathedral of the Red Void",
    creator: "Nadia Kestrel",
    kind: "comic",
    navIcon: "comics",
    aspect: "portrait",
    formatLabel: "CBZ · Issue #4",
    year: 2025,
    rating: 5,
    genres: ["Sci-Fi", "Graphic Novel"],
    rationale: "Because you liked Arcane",
    artwork: { kind: "image", src: "/dev/reference-covers/crimson-comic.jpg" },
  },
  {
    id: "piranesi",
    title: "Piranesi",
    creator: "Susanna Clarke",
    kind: "book",
    navIcon: "books",
    aspect: "portrait",
    formatLabel: "EPUB 3.3",
    year: 2020,
    rating: 5,
    genres: ["Fantasy", "Literary"],
    finished: true,
    favorited: true,
    rationale: "Because you liked The Priory of the Orange Tree",
    artwork: {
      kind: "typographic",
      bg: "#f4efe6",
      ink: "#1c1917",
      accent: "#9c4b3b",
      publisher: "BLOOMSBURY",
    },
  },
  {
    id: "night-circus",
    title: "The Night Circus",
    creator: "Erin Morgenstern",
    kind: "book",
    navIcon: "books",
    aspect: "portrait",
    formatLabel: "EPUB 3.3",
    year: 2011,
    rating: 5,
    genres: ["Fantasy", "Historical"],
    rationale: "Popular in Fantasy Book Club",
    artwork: {
      kind: "typographic",
      bg: "#16151a",
      ink: "#f6f2ee",
      accent: "#d94f5c",
      publisher: "DOUBLEDAY",
    },
  },
  {
    id: "dcc",
    title: "Dungeon Crawler Carl",
    creator: "Matt Dinniman",
    kind: "book",
    navIcon: "books",
    aspect: "portrait",
    formatLabel: "EPUB · Audio",
    year: 2020,
    rating: 5,
    genres: ["Fantasy", "Humor"],
    series: "Dungeon Crawler Carl · #1",
    rationale: "Recommended by Cynthia",
    artwork: {
      kind: "typographic",
      bg: "#e9c46a",
      ink: "#1b1412",
      accent: "#b5362c",
      publisher: "ACE BOOKS",
    },
  },
  {
    id: "unmatched-draft",
    title: "Field Notes on Northern Moss",
    creator: "Linnea Holm",
    kind: "book",
    navIcon: "books",
    aspect: "portrait",
    formatLabel: "PDF · Local",
    year: 2024,
    genres: ["Nonfiction", "Botany"],
    finished: true,
    artwork: { kind: "missing" },
  },
];

export const ALBUM_TRACKS = [
  { num: "01", title: "Chokehold", duration: "5:04", playing: false },
  { num: "02", title: "The Summoning", duration: "6:35", playing: false },
  { num: "03", title: "Granite", duration: "3:45", playing: true },
  { num: "04", title: "Aqua Regia", duration: "3:56", playing: false },
  { num: "05", title: "Vore", duration: "5:39", playing: false },
  { num: "06", title: "Ascensionism", duration: "7:08", playing: false },
];

export const TV_EPISODES = [
  {
    num: "E01",
    title: "Welcome to the Playground",
    runtime: "43m",
    progress: 1,
    status: "Watched",
  },
  {
    num: "E02",
    title: "Some Mysteries Are Better Left Unsolved",
    runtime: "40m",
    progress: 1,
    status: "Watched",
  },
  {
    num: "E03",
    title: "The Base Violence Necessary for Change",
    runtime: "44m",
    progress: 1,
    status: "Watched",
  },
  {
    num: "E04",
    title: "Happy Progress Day!",
    runtime: "40m",
    progress: 1,
    status: "Watched",
  },
  {
    num: "E05",
    title: "Everybody Wants to Be My Enemy",
    runtime: "41m",
    progress: 0.56,
    status: "18m left",
  },
  {
    num: "E06",
    title: "When These Walls Come Tumbling Down",
    runtime: "42m",
    progress: 0,
    status: "Up next",
  },
];

export interface AdminJobRow {
  id: string;
  source: string;
  domain: string;
  mode: string;
  items: number;
  sizeGb: number;
  status: "active" | "completed" | "paused" | "abandoned";
  statusLabel: string;
  lastRun: string;
  notes: string;
}

export const ADMIN_SOURCE_ROWS: AdminJobRow[] = [
  {
    id: "src-books",
    source: "Primary Books Volume",
    domain: "Books",
    mode: "Managed",
    items: 428,
    sizeGb: 14.2,
    status: "completed",
    statusLabel: "Healthy",
    lastRun: "14m ago",
    notes: "Watched root · EPUB 3.4 + PDF checksum validation enabled.",
  },
  {
    id: "src-audio",
    source: "Audiobook Archive (NAS)",
    domain: "Audiobooks",
    mode: "Read-only",
    items: 94,
    sizeGb: 68.5,
    status: "active",
    statusLabel: "Indexing",
    lastRun: "Running",
    notes: "FFprobe chapter track extraction · 2 items remaining in queue.",
  },
  {
    id: "src-comics",
    source: "Comics & Graphic Novels",
    domain: "Comics",
    mode: "Managed",
    items: 216,
    sizeGb: 41.8,
    status: "completed",
    statusLabel: "Healthy",
    lastRun: "3h ago",
    notes: "CBZ/CBR archive quarantine scan active · 0 deferred files.",
  },
  {
    id: "src-music",
    source: "Lossless Music Library",
    domain: "Music",
    mode: "Read-only",
    items: 1842,
    sizeGb: 312.4,
    status: "paused",
    statusLabel: "Attention",
    lastRun: "Yesterday",
    notes: "3 albums awaiting MusicBrainz ambiguity confirmation.",
  },
  {
    id: "src-tv",
    source: "Cinema & Series Storage",
    domain: "Movies · TV",
    mode: "External",
    items: 312,
    sizeGb: 1480.0,
    status: "abandoned",
    statusLabel: "Disabled",
    lastRun: "12d ago",
    notes: "Scheduled scan paused by administrator while migrating volume.",
  },
];
