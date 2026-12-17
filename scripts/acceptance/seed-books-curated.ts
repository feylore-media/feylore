import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { hash } from "@node-rs/argon2";
import JSZip from "jszip";
import { chromium } from "playwright";
import { createDb, createPool } from "../../src/server/db/client.js";
import * as schema from "../../src/server/db/schema.js";
import { applyStartupMigrations } from "../../src/server/db/startup-migrations.js";
import { initializeSystemRecords } from "../../src/server/db/system-seed.js";
import { generateId } from "../../src/server/security/crypto.js";
import { buildMinimalEpub } from "../../tests/fixtures/epub/build-minimal-epub.js";
import { buildTaggedMp3 } from "../../tests/fixtures/audio/build-mp3.js";

const DATABASE_URL =
  process.env.DATABASE_URL ??
  "postgresql://feylore:feylore@127.0.0.1:55432/feylore_books_accept";
const STORAGE_ROOT = path.resolve(
  process.env.STORAGE_ROOT ?? ".acceptance/books-module-storage",
);
const ACCEPT_PASSWORD =
  process.env.FEYLORE_ACCEPT_PASSWORD ?? "FeyloreAccept!2026";
const EDGE_PATH =
  process.env.EDGE_PATH ??
  "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe";

interface CoverSpec {
  key: string;
  title: string;
  author: string;
  subtitle?: string;
  seriesBadge?: string;
  bg1: string;
  bg2: string;
  accent: string;
  motif:
    "arch" | "botanical" | "compass" | "constellation" | "geometric" | "waves";
}

interface BookSeedSpec {
  key: string;
  id: string;
  slug: string;
  title: string;
  subtitle?: string;
  authorKeys: string[];
  description?: string;
  genres: string[];
  tags: string[];
  seriesKey?: string;
  seriesPosition?: number;
  publisher?: string;
  publicationDate?: string;
  language?: string;
  pageCount?: number;
  isbn13?: string;
  isbn10?: string;
  cover?: Omit<CoverSpec, "key" | "title" | "author">;
  readingStatus?: "unread" | "reading" | "paused" | "finished" | "abandoned";
  progressPct?: number;
  rating?: number;
  favorite?: boolean;
  formats?: Array<{
    format: "epub" | "pdf" | "cbz" | "mobi";
    editionLabel?: string;
    isbn13?: string;
    unavailable?: boolean;
    readOnly?: boolean;
    mediaOverlays?: boolean;
  }>;
  physicalCopies?: Array<{
    format: "hardcover" | "paperback" | "trade_paperback";
    edition: string;
    location: string;
    condition: "new" | "like_new" | "very_good" | "good";
    isSigned?: boolean;
    signer?: string;
    loanedTo?: string;
  }>;
  linkedAudiobook?: boolean;
  scenario?: string;
}

const AUTHORS = [
  {
    key: "clara-vance",
    id: "au0001",
    slug: "clara-vance",
    name: "Clara Vance",
    sortName: "Vance, Clara",
    bio: "Clara Vance writes atmospheric fantasy and speculative mysteries steeped in folklore, maritime cartography, and architectural memory.",
    bg1: "#2a1b3d",
    bg2: "#5a3269",
    accent: "#f3c6a5",
  },
  {
    key: "julian-mercer",
    id: "au0002",
    slug: "julian-mercer",
    name: "Julian Mercer",
    sortName: "Mercer, Julian",
    bio: "Julian Mercer is an astronomer-turned-novelist known for lyrical space-archive epics and finely plotted scientific mysteries.",
    bg1: "#102338",
    bg2: "#264d73",
    accent: "#9ad1f5",
  },
  {
    key: "nadia-okafor",
    id: "au0003",
    slug: "nadia-okafor",
    name: "Nadia Okafor",
    sortName: "Okafor, Nadia",
    bio: "Nadia Okafor blends botanical clockwork fantasy with intimate character studies set across guild cities and glasshouses.",
    bg1: "#163026",
    bg2: "#2e5e4a",
    accent: "#d9e69c",
  },
  {
    key: "henrik-lindholm",
    id: "au0004",
    slug: "henrik-lindholm",
    name: "Henrik Lindholm",
    sortName: "Lindholm, Henrik",
    bio: "Henrik Lindholm writes maritime historical fiction and Nordic coastal thrillers exploring lighthouses, tides, and lost expeditions.",
    bg1: "#1a2830",
    bg2: "#3b5663",
    accent: "#e8c48d",
  },
  {
    key: "miriam-chen",
    id: "au0005",
    slug: "miriam-chen",
    name: "Miriam Chen",
    sortName: "Chen, Miriam",
    bio: "Miriam Chen writes literary speculative novels, essays on bookbinding history, and illustrated field guides.",
    bg1: "#3b1c24",
    bg2: "#703642",
    accent: "#f2d3b1",
  },
];

const SERIES_SPECS = [
  {
    key: "lantern-chronicles",
    id: "11111111-1111-4111-8111-111111111101",
    name: "The Lantern Chronicles",
    description:
      "When the tide-lanterns guarding the submerged city of Veren begin to dim, apprentice archivist Lyra Thorne uncovers a century-old treaty bound in salt, ink, and starlight.",
  },
  {
    key: "starlight-archives",
    id: "11111111-1111-4111-8111-111111111102",
    name: "The Starlight Archives",
    description:
      "A completed trilogy following deep-orbit librarians who preserve vanishing planetary histories inside crystalline memory vaults.",
  },
  {
    key: "clockwork-moss",
    id: "11111111-1111-4111-8111-111111111103",
    name: "Clockwork & Moss",
    description:
      "Inside the conservatory towers of Alveron, mechanical pollinators and living glasshouses keep a delicate peace between rival guild houses.",
  },
  {
    key: "tidebound",
    id: "11111111-1111-4111-8111-111111111104",
    name: "Tidebound",
    description:
      "Chronicles of northern storm-keepers, charted straits, and ships that return from winter fog carrying impossible ledgers.",
  },
  {
    key: "glass-cartographer",
    id: "11111111-1111-4111-8111-111111111105",
    name: "The Glass Cartographer",
    description:
      "An intimate single-volume opening to an ongoing cartographic fantasy saga of mirrored maps and shifting borders.",
  },
];

const BOOKS: BookSeedSpec[] = [
  // Series 1: The Lantern Chronicles (5 books: 3 finished, 1 reading 68%, 1 unread)
  {
    key: "lantern-1",
    id: "bk0001",
    slug: "the-lantern-of-veren",
    title: "The Lantern of Veren",
    subtitle: "Book One of the Lantern Chronicles",
    authorKeys: ["clara-vance"],
    description:
      "Beneath the tidal arches of Veren, apprentice archivist Lyra Thorne discovers a ledger written in vanishing ink. As the harbour lanterns falter one by one, she must decode a forgotten covenant before the winter equinox claims the lower city.",
    genres: ["Fantasy", "Mystery", "Atmospheric"],
    tags: ["Found Family", "Slow Burn", "Rich Worldbuilding"],
    seriesKey: "lantern-chronicles",
    seriesPosition: 1,
    publisher: "Northstar Press",
    publicationDate: "2021-04-14",
    language: "en",
    pageCount: 418,
    isbn13: "9781954001015",
    isbn10: "195400101X",
    cover: {
      bg1: "#1a1333",
      bg2: "#4b2663",
      accent: "#f6c978",
      motif: "arch",
      seriesBadge: "#1",
    },
    readingStatus: "finished",
    progressPct: 100,
    rating: 5,
    favorite: true,
    formats: [
      {
        format: "epub",
        editionLabel: "First Digital Edition",
        isbn13: "9781954001015",
        mediaOverlays: true,
      },
    ],
    physicalCopies: [
      {
        format: "hardcover",
        edition: "First Print Illustrated Hardcover",
        location: "Living Room — Shelf A",
        condition: "like_new",
        isSigned: true,
        signer: "Clara Vance",
      },
    ],
    linkedAudiobook: true,
    scenario: "conventional-epub-and-audiobook",
  },
  {
    key: "lantern-2",
    id: "bk0002",
    slug: "city-of-salt-and-glass",
    title: "City of Salt and Glass",
    subtitle: "Book Two of the Lantern Chronicles",
    authorKeys: ["clara-vance"],
    description:
      "Following the equinox flood, Lyra sails north to the mirrored salt citadels where guild mapmakers trade memories for safe passage across the fogbound straits.",
    genres: ["Fantasy", "Adventure", "Mystery"],
    tags: ["Maritime", "Political Intrigue"],
    seriesKey: "lantern-chronicles",
    seriesPosition: 2,
    publisher: "Northstar Press",
    publicationDate: "2022-05-19",
    language: "en",
    pageCount: 462,
    isbn13: "9781954001022",
    cover: {
      bg1: "#112a3b",
      bg2: "#2a6278",
      accent: "#f0d9a3",
      motif: "waves",
      seriesBadge: "#2",
    },
    readingStatus: "finished",
    progressPct: 100,
    rating: 4,
    formats: [
      {
        format: "epub",
        editionLabel: "Standard Ebook",
        isbn13: "9781954001022",
      },
    ],
  },
  {
    key: "lantern-3",
    id: "bk0003",
    slug: "crown-of-ash-and-amber",
    title: "Crown of Ash and Amber",
    subtitle: "Book Three of the Lantern Chronicles",
    authorKeys: ["clara-vance"],
    description:
      "When the amber vaults beneath the Grand Conservatory fracture, old alliances splinter and an exiled bell-founder offers Lyra the final key to the lantern network.",
    genres: ["Fantasy", "Romance", "Atmospheric"],
    tags: ["Character Driven", "Dark Academia"],
    seriesKey: "lantern-chronicles",
    seriesPosition: 3,
    publisher: "Northstar Press",
    publicationDate: "2023-09-07",
    language: "en",
    pageCount: 496,
    isbn13: "9781954001039",
    cover: {
      bg1: "#3b1721",
      bg2: "#823139",
      accent: "#f7c783",
      motif: "botanical",
      seriesBadge: "#3",
    },
    readingStatus: "finished",
    progressPct: 100,
    rating: 5,
    favorite: true,
    formats: [
      {
        format: "epub",
        editionLabel: "Standard Ebook",
        isbn13: "9781954001039",
      },
    ],
  },
  {
    key: "lantern-4",
    id: "bk0004",
    slug: "the-winter-harbour",
    title: "The Winter Harbour",
    subtitle: "Book Four of the Lantern Chronicles",
    authorKeys: ["clara-vance"],
    description:
      "Winter locks the archipelago in blue ice. Inside the Lighthouse of Nine Mirrors, Lyra races to complete the harmonic chart before the eclipse.",
    genres: ["Fantasy", "Adventure", "Mystery"],
    tags: ["Winter Setting", "High Stakes"],
    seriesKey: "lantern-chronicles",
    seriesPosition: 4,
    publisher: "Northstar Press",
    publicationDate: "2024-11-12",
    language: "en",
    pageCount: 528,
    isbn13: "9781954001046",
    cover: {
      bg1: "#14213d",
      bg2: "#3b5998",
      accent: "#e0f2fe",
      motif: "constellation",
      seriesBadge: "#4",
    },
    readingStatus: "reading",
    progressPct: 68,
    rating: 4,
    formats: [
      {
        format: "epub",
        editionLabel: "US Ebook Edition",
        isbn13: "9781954001046",
      },
      {
        format: "epub",
        editionLabel: "UK Collector's Revised Edition",
        isbn13: "9781954001992",
      },
    ],
    scenario: "multiple-editions",
  },
  {
    key: "lantern-5",
    id: "bk0005",
    slug: "dawn-over-the-archipelago",
    title: "Dawn Over the Archipelago",
    subtitle: "Book Five of the Lantern Chronicles",
    authorKeys: ["clara-vance"],
    description:
      "The culminating volume of the Lantern Chronicles brings every harbour keeper, archivist, and mapmaker together as the meridian bells ring across Veren.",
    genres: ["Fantasy", "Adventure"],
    tags: ["Series Finale", "Epic"],
    seriesKey: "lantern-chronicles",
    seriesPosition: 5,
    publisher: "Northstar Press",
    publicationDate: "2025-10-21",
    language: "en",
    pageCount: 564,
    isbn13: "9781954001053",
    cover: {
      bg1: "#4a2511",
      bg2: "#b85d19",
      accent: "#fde68a",
      motif: "compass",
      seriesBadge: "#5",
    },
    readingStatus: "unread",
    formats: [
      {
        format: "epub",
        editionLabel: "First Digital Edition",
        isbn13: "9781954001053",
      },
    ],
  },

  // Series 2: The Starlight Archives (3 books: 3/3 completed)
  {
    key: "starlight-1",
    id: "bk0006",
    slug: "vault-of-distant-suns",
    title: "Vault of Distant Suns",
    authorKeys: ["julian-mercer"],
    description:
      "Deep in the Lagrange belt, archivist Soren Vale catalogues the last broadcasts of extinct observatories and detects a pattern hidden inside stellar parallax.",
    genres: ["Science Fiction", "Mystery"],
    tags: ["Space Opera", "Libraries"],
    seriesKey: "starlight-archives",
    seriesPosition: 1,
    publisher: "Orbital House",
    publicationDate: "2020-02-11",
    language: "en",
    pageCount: 384,
    isbn13: "9781954002012",
    cover: {
      bg1: "#0c1426",
      bg2: "#1d3557",
      accent: "#a8dadc",
      motif: "constellation",
      seriesBadge: "#1",
    },
    readingStatus: "finished",
    progressPct: 100,
    rating: 5,
    favorite: true,
    formats: [
      {
        format: "epub",
        editionLabel: "First Edition",
        isbn13: "9781954002012",
      },
    ],
  },
  {
    key: "starlight-2",
    id: "bk0007",
    slug: "meridian-of-echoes",
    title: "Meridian of Echoes",
    authorKeys: ["julian-mercer"],
    description:
      "A signal older than human flight pulls the archive vessel toward a rogue moon wrapped in crystalline rings.",
    genres: ["Science Fiction", "Adventure"],
    tags: ["First Contact", "Atmospheric"],
    seriesKey: "starlight-archives",
    seriesPosition: 2,
    publisher: "Orbital House",
    publicationDate: "2021-06-15",
    language: "en",
    pageCount: 412,
    isbn13: "9781954002029",
    cover: {
      bg1: "#181433",
      bg2: "#3b2c70",
      accent: "#c4b5fd",
      motif: "geometric",
      seriesBadge: "#2",
    },
    readingStatus: "finished",
    progressPct: 100,
    rating: 4,
    formats: [
      {
        format: "epub",
        editionLabel: "First Edition",
        isbn13: "9781954002029",
      },
    ],
  },
  {
    key: "starlight-3",
    id: "bk0008",
    slug: "the-last-ephemeris",
    title: "The Last Ephemeris",
    authorKeys: ["julian-mercer"],
    description:
      "To preserve the combined memory of seven worlds, Soren must decide which histories deserve to cross the great dark.",
    genres: ["Science Fiction", "Literary"],
    tags: ["Hopeful", "Philosophical"],
    seriesKey: "starlight-archives",
    seriesPosition: 3,
    publisher: "Orbital House",
    publicationDate: "2022-11-08",
    language: "en",
    pageCount: 448,
    isbn13: "9781954002036",
    cover: {
      bg1: "#0e222b",
      bg2: "#1f5963",
      accent: "#99f6e4",
      motif: "compass",
      seriesBadge: "#3",
    },
    readingStatus: "finished",
    progressPct: 100,
    rating: 5,
    formats: [
      {
        format: "epub",
        editionLabel: "First Edition",
        isbn13: "9781954002036",
      },
    ],
  },

  // Series 3: Clockwork & Moss (2 books: 0/2 unread)
  {
    key: "clockwork-1",
    id: "bk0009",
    slug: "the-botanists-automaton",
    title: "The Botanist's Automaton",
    authorKeys: ["nadia-okafor"],
    description:
      "In the emerald glasshouses of Alveron, a clockmaker's daughter builds a brass moth capable of pollinating night-blooming orchids thought extinct for two centuries.",
    genres: ["Fantasy", "Steampunk", "Cozy"],
    tags: ["Botanical", "Craftsmanship"],
    seriesKey: "clockwork-moss",
    seriesPosition: 1,
    publisher: "Verdant Guild Books",
    publicationDate: "2024-03-19",
    language: "en",
    pageCount: 356,
    isbn13: "9781954003019",
    cover: {
      bg1: "#14291d",
      bg2: "#2d5a3f",
      accent: "#e9d8a6",
      motif: "botanical",
      seriesBadge: "#1",
    },
    readingStatus: "unread",
    formats: [
      {
        format: "epub",
        editionLabel: "Illustrated Omnibus",
        isbn13: "9781954003019",
      },
      {
        format: "pdf",
        editionLabel: "Illustrated Omnibus",
        isbn13: "9781954003019",
      },
      { format: "cbz", editionLabel: "Companion Sketchbook Archive" },
    ],
    scenario: "multiple-digital-formats",
  },
  {
    key: "clockwork-2",
    id: "bk0010",
    slug: "greenhouse-of-brass-bells",
    title: "Greenhouse of Brass Bells",
    authorKeys: ["nadia-okafor"],
    description:
      "A winter conservatory summit turns perilous when the guild's master horologist disappears inside the subterranean root-vaults.",
    genres: ["Fantasy", "Mystery", "Cozy"],
    tags: ["Botanical", "Guild Politics"],
    seriesKey: "clockwork-moss",
    seriesPosition: 2,
    publisher: "Verdant Guild Books",
    publicationDate: "2025-04-22",
    language: "en",
    pageCount: 378,
    isbn13: "9781954003026",
    cover: {
      bg1: "#213318",
      bg2: "#4f6d2e",
      accent: "#f4d58d",
      motif: "arch",
      seriesBadge: "#2",
    },
    readingStatus: "unread",
    formats: [
      {
        format: "epub",
        editionLabel: "First Digital Edition",
        isbn13: "9781954003026",
      },
    ],
  },

  // Series 4: Tidebound (4 books: 1 finished, 1 reading 34%, 1 physical-only, 1 unread)
  {
    key: "tide-1",
    id: "bk0011",
    slug: "keepers-of-the-northern-sound",
    title: "Keepers of the Northern Sound",
    authorKeys: ["henrik-lindholm"],
    description:
      "Along the storm-carved fjords of 1894, three lighthouse apprentices maintain the great Fresnel lamps while charting an uncharted shoal.",
    genres: ["Historical Fiction", "Maritime"],
    tags: ["Atmospheric", "Slow Burn"],
    seriesKey: "tidebound",
    seriesPosition: 1,
    publisher: "Fjord & Folio",
    publicationDate: "2019-09-10",
    language: "en",
    pageCount: 392,
    isbn13: "9781954004016",
    cover: {
      bg1: "#18242e",
      bg2: "#334e63",
      accent: "#e9c46a",
      motif: "waves",
      seriesBadge: "#1",
    },
    readingStatus: "finished",
    progressPct: 100,
    rating: 4,
    formats: [
      { format: "epub", editionLabel: "Trade Ebook", isbn13: "9781954004016" },
    ],
  },
  {
    key: "tide-2",
    id: "bk0012",
    slug: "ledger-of-the-white-squall",
    title: "Ledger of the White Squall",
    authorKeys: ["henrik-lindholm"],
    description:
      "A salvaged ship's log washes ashore in Bergen bearing entries dated two weeks in the future.",
    genres: ["Historical Fiction", "Mystery", "Maritime"],
    tags: ["Nautical", "Suspense"],
    seriesKey: "tidebound",
    seriesPosition: 2,
    publisher: "Fjord & Folio",
    publicationDate: "2021-01-26",
    language: "en",
    pageCount: 404,
    isbn13: "9781954004023",
    cover: {
      bg1: "#1c2a30",
      bg2: "#45636b",
      accent: "#f4a261",
      motif: "compass",
      seriesBadge: "#2",
    },
    readingStatus: "reading",
    progressPct: 34,
    formats: [
      { format: "epub", editionLabel: "Trade Ebook", isbn13: "9781954004023" },
    ],
  },
  {
    key: "tide-3",
    id: "bk0013",
    slug: "the-soundings-of-skagerrak",
    title: "The Soundings of Skagerrak",
    authorKeys: ["henrik-lindholm"],
    description:
      "A collector's clothbound edition documenting the lost soundings of the Skagerrak passage, held exclusively in the personal physical library.",
    genres: ["Historical Fiction", "Maritime"],
    tags: ["Collector Edition", "Physical Only"],
    seriesKey: "tidebound",
    seriesPosition: 3,
    publisher: "Fjord & Folio",
    publicationDate: "2023-03-14",
    language: "en",
    pageCount: 430,
    isbn13: "9781954004030",
    cover: {
      bg1: "#291d18",
      bg2: "#6b4433",
      accent: "#f2cc8f",
      motif: "arch",
      seriesBadge: "#3",
    },
    readingStatus: "unread",
    physicalCopies: [
      {
        format: "hardcover",
        edition: "Numbered Linen Hardcover",
        location: "Study — Top Shelf",
        condition: "new",
        isSigned: true,
        signer: "Henrik Lindholm",
        loanedTo: "Samira K.",
      },
    ],
    scenario: "physical-only",
  },
  {
    key: "tide-4",
    id: "bk0014",
    slug: "harbour-of-the-long-night",
    title: "Harbour of the Long Night",
    authorKeys: ["henrik-lindholm"],
    description:
      "During the polar winter, the final watchtower holds against the ice pack as distant ships signal from beyond the horizon.",
    genres: ["Historical Fiction", "Maritime"],
    tags: ["Winter Setting"],
    seriesKey: "tidebound",
    seriesPosition: 4,
    publisher: "Fjord & Folio",
    publicationDate: "2025-02-04",
    language: "en",
    pageCount: 452,
    isbn13: "9781954004047",
    cover: {
      bg1: "#111827",
      bg2: "#374151",
      accent: "#93c5fd",
      motif: "constellation",
      seriesBadge: "#4",
    },
    readingStatus: "unread",
    formats: [
      {
        format: "epub",
        editionLabel: "First Digital Edition",
        isbn13: "9781954004047",
      },
    ],
  },

  // Series 5: Single-book series
  {
    key: "glass-1",
    id: "bk0015",
    slug: "atlas-of-vanishing-rooms",
    title: "Atlas of Vanishing Rooms",
    authorKeys: ["miriam-chen"],
    description:
      "A young architectural restorer inherits a portfolio of copperplate blueprints depicting rooms that appear in great libraries only during lunar eclipses.",
    genres: ["Literary", "Fantasy", "Dark Academia"],
    tags: ["Libraries", "Architecture"],
    seriesKey: "glass-cartographer",
    seriesPosition: 1,
    publisher: "Atelier Press",
    publicationDate: "2024-08-27",
    language: "en",
    pageCount: 336,
    isbn13: "9781954005013",
    cover: {
      bg1: "#3d1a24",
      bg2: "#7a2e42",
      accent: "#f6d6ad",
      motif: "geometric",
      seriesBadge: "#1",
    },
    readingStatus: "paused",
    progressPct: 42,
    rating: 4,
    formats: [
      {
        format: "epub",
        editionLabel: "First Edition",
        isbn13: "9781954005013",
      },
    ],
  },

  // Standalone works + edge-case scenarios
  {
    key: "incomplete-meta",
    id: "bk0016",
    slug: "untitled-field-notes-1928",
    title: "Untitled Field Notes (1928)",
    authorKeys: [],
    genres: [],
    tags: [],
    formats: [{ format: "epub", editionLabel: "Raw Import" }],
    scenario: "incomplete-metadata",
  },
  {
    key: "unavailable-rep",
    id: "bk0017",
    slug: "chronicles-of-the-lost-press",
    title: "Chronicles of the Lost Press",
    subtitle: "Archival Legacy Format Edition",
    authorKeys: ["miriam-chen"],
    description:
      "An out-of-print anthology preserved in an incompatible legacy format and an unavailable archived volume, demonstrating safe status handling without fake playback controls.",
    genres: ["Non-Fiction", "History"],
    tags: ["Bookbinding", "Archive"],
    publisher: "Atelier Press",
    publicationDate: "2018-05-03",
    language: "en",
    pageCount: 288,
    isbn13: "9781954006010",
    cover: {
      bg1: "#2b241d",
      bg2: "#5c4b3b",
      accent: "#e5c890",
      motif: "geometric",
    },
    formats: [
      { format: "mobi", editionLabel: "Legacy MOBI Transfer", readOnly: true },
      {
        format: "epub",
        editionLabel: "Missing Volume Copy",
        unavailable: true,
      },
    ],
    scenario: "unavailable-or-incompatible",
  },
  {
    key: "standalone-1",
    id: "bk0018",
    slug: "the-bookbinders-almanac",
    title: "The Bookbinder's Almanac",
    authorKeys: ["miriam-chen"],
    description:
      "A richly illustrated guide to marbled endpapers, sewn bindings, archival paper conservation, and personal library stewardship.",
    genres: ["Non-Fiction", "Craft"],
    tags: ["Bookbinding", "Reference"],
    publisher: "Atelier Press",
    publicationDate: "2023-10-10",
    language: "en",
    pageCount: 312,
    isbn13: "9781954007017",
    cover: {
      bg1: "#2d1f16",
      bg2: "#6b4226",
      accent: "#f3d5a5",
      motif: "botanical",
    },
    readingStatus: "finished",
    progressPct: 100,
    rating: 5,
    favorite: true,
    formats: [
      {
        format: "epub",
        editionLabel: "Revised Second Printing",
        isbn13: "9781954007017",
      },
    ],
  },
  {
    key: "standalone-2",
    id: "bk0019",
    slug: "letters-from-observatory-hill",
    title: "Letters from Observatory Hill",
    authorKeys: ["julian-mercer", "clara-vance"],
    description:
      "An epistolary speculative novel exchanged between an alpine astronomer and a coastal botanist across a shifting century.",
    genres: ["Literary", "Science Fiction", "Romance"],
    tags: ["Epistolary", "Co-authored"],
    publisher: "Orbital House",
    publicationDate: "2024-06-04",
    language: "en",
    pageCount: 344,
    isbn13: "9781954008014",
    cover: {
      bg1: "#1a2238",
      bg2: "#4b4e8f",
      accent: "#ffd6a5",
      motif: "constellation",
    },
    readingStatus: "reading",
    progressPct: 22,
    formats: [
      {
        format: "epub",
        editionLabel: "First Edition",
        isbn13: "9781954008014",
      },
    ],
  },
  {
    key: "standalone-3",
    id: "bk0020",
    slug: "orchard-of-silver-gears",
    title: "Orchard of Silver Gears",
    authorKeys: ["nadia-okafor"],
    description:
      "Short stories of mechanical songbirds, winter conservatories, and traveling tea-merchants across the eastern guilds.",
    genres: ["Fantasy", "Short Stories", "Cozy"],
    tags: ["Anthology", "Whimsical"],
    publisher: "Verdant Guild Books",
    publicationDate: "2022-09-15",
    language: "en",
    pageCount: 274,
    isbn13: "9781954009011",
    cover: {
      bg1: "#192e29",
      bg2: "#2e6b5e",
      accent: "#f7e1a0",
      motif: "botanical",
    },
    readingStatus: "abandoned",
    progressPct: 18,
    formats: [
      {
        format: "epub",
        editionLabel: "First Edition",
        isbn13: "9781954009011",
      },
    ],
  },
  {
    key: "standalone-4",
    id: "bk0021",
    slug: "nocturne-in-cobalt",
    title: "Nocturne in Cobalt",
    authorKeys: ["clara-vance"],
    description:
      "A chamber mystery unfolding over a single snowy evening inside a conservatory concert hall overlooking the Baltic.",
    genres: ["Mystery", "Literary"],
    tags: ["Closed Circle", "Music"],
    publisher: "Northstar Press",
    publicationDate: "2020-11-17",
    language: "en",
    pageCount: 298,
    isbn13: "9781954010017",
    cover: { bg1: "#0f1c3f", bg2: "#284b8c", accent: "#f8d49d", motif: "arch" },
    readingStatus: "unread",
    formats: [
      {
        format: "epub",
        editionLabel: "First Edition",
        isbn13: "9781954010017",
      },
    ],
  },
  {
    key: "standalone-5",
    id: "bk0022",
    slug: "maps-of-the-silent-sea",
    title: "Maps of the Silent Sea",
    authorKeys: ["henrik-lindholm"],
    description:
      "Essays on seventeenth-century sea charts, magnetic variation, and phantom islands that persisted in atlases for generations.",
    genres: ["Non-Fiction", "History", "Maritime"],
    tags: ["Cartography", "Essays"],
    publisher: "Fjord & Folio",
    publicationDate: "2022-04-05",
    language: "en",
    pageCount: 320,
    isbn13: "9781954011014",
    cover: {
      bg1: "#1b2b34",
      bg2: "#3c5a69",
      accent: "#f3c98b",
      motif: "compass",
    },
    readingStatus: "unread",
    formats: [
      {
        format: "epub",
        editionLabel: "First Edition",
        isbn13: "9781954011014",
      },
    ],
  },
  {
    key: "standalone-6",
    id: "bk0023",
    slug: "the-amber-observatory",
    title: "The Amber Observatory",
    authorKeys: ["julian-mercer"],
    description:
      "When a retired lens-grinder restores a nineteenth-century refractor, the night sky over Prague reveals constellations no modern survey records.",
    genres: ["Science Fiction", "Historical Fiction"],
    tags: ["Astronomy", "Atmospheric"],
    publisher: "Orbital House",
    publicationDate: "2023-07-18",
    language: "en",
    pageCount: 368,
    isbn13: "9781954012011",
    cover: {
      bg1: "#301d10",
      bg2: "#7d4a1e",
      accent: "#fde68a",
      motif: "constellation",
    },
    readingStatus: "unread",
    formats: [
      {
        format: "epub",
        editionLabel: "First Edition",
        isbn13: "9781954012011",
      },
    ],
  },
  {
    key: "standalone-7",
    id: "bk0024",
    slug: "paper-lanterns-of-kyoto",
    title: "Paper Lanterns of Kyoto",
    authorKeys: ["miriam-chen"],
    description:
      "A quiet seasonal meditation on handmade washi paper, traditional calligraphy workshops, and family bookshops tucked down narrow alleys.",
    genres: ["Non-Fiction", "Travel", "Literary"],
    tags: ["Craftsmanship", "Quiet Reads"],
    publisher: "Atelier Press",
    publicationDate: "2025-01-28",
    language: "en",
    pageCount: 256,
    isbn13: "9781954013018",
    cover: {
      bg1: "#3b1f1e",
      bg2: "#8a3d35",
      accent: "#fce3b8",
      motif: "waves",
    },
    readingStatus: "finished",
    progressPct: 100,
    rating: 5,
    formats: [
      {
        format: "epub",
        editionLabel: "First Edition",
        isbn13: "9781954013018",
      },
    ],
  },
];

function escapeHtml(text: string): string {
  return text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function motifSvg(motif: CoverSpec["motif"], accent: string): string {
  switch (motif) {
    case "arch":
      return `<svg viewBox="0 0 400 600" width="400" height="600" style="position:absolute;inset:0;opacity:.22">
        <path d="M70 540 V230 A130 130 0 0 1 330 230 V540" fill="none" stroke="${accent}" stroke-width="3"/>
        <path d="M98 540 V235 A102 102 0 0 1 302 235 V540" fill="none" stroke="${accent}" stroke-width="1.5"/>
        <circle cx="200" cy="145" r="24" fill="none" stroke="${accent}" stroke-width="2"/>
        <circle cx="200" cy="145" r="5" fill="${accent}"/>
      </svg>`;
    case "constellation":
      return `<svg viewBox="0 0 400 600" width="400" height="600" style="position:absolute;inset:0;opacity:.3">
        <polyline points="70,130 140,180 230,120 315,175 270,250 170,230" fill="none" stroke="${accent}" stroke-width="1.5" stroke-dasharray="4 4"/>
        <circle cx="70" cy="130" r="4" fill="${accent}"/><circle cx="140" cy="180" r="5" fill="${accent}"/>
        <circle cx="230" cy="120" r="6" fill="${accent}"/><circle cx="315" cy="175" r="4" fill="${accent}"/>
        <circle cx="270" cy="250" r="5" fill="${accent}"/><circle cx="170" cy="230" r="3" fill="${accent}"/>
        <circle cx="200" cy="465" r="72" fill="none" stroke="${accent}" stroke-width="1.5"/>
        <circle cx="200" cy="465" r="48" fill="none" stroke="${accent}" stroke-width="1"/>
      </svg>`;
    case "botanical":
      return `<svg viewBox="0 0 400 600" width="400" height="600" style="position:absolute;inset:0;opacity:.24">
        <path d="M200 540 C200 410 200 280 200 120" stroke="${accent}" stroke-width="2" fill="none"/>
        <path d="M200 420 C130 390 105 340 120 290 C165 305 190 355 200 420Z" fill="none" stroke="${accent}" stroke-width="2"/>
        <path d="M200 370 C270 340 295 290 280 240 C235 255 210 305 200 370Z" fill="none" stroke="${accent}" stroke-width="2"/>
        <path d="M200 270 C140 245 125 195 140 155 C178 175 194 215 200 270Z" fill="none" stroke="${accent}" stroke-width="2"/>
        <circle cx="200" cy="108" r="16" fill="none" stroke="${accent}" stroke-width="2"/>
      </svg>`;
    case "compass":
      return `<svg viewBox="0 0 400 600" width="400" height="600" style="position:absolute;inset:0;opacity:.26">
        <circle cx="200" cy="445" r="88" fill="none" stroke="${accent}" stroke-width="2"/>
        <circle cx="200" cy="445" r="64" fill="none" stroke="${accent}" stroke-width="1"/>
        <polygon points="200,342 214,431 303,445 214,459 200,548 186,459 97,445 186,431" fill="none" stroke="${accent}" stroke-width="1.8"/>
      </svg>`;
    case "waves":
      return `<svg viewBox="0 0 400 600" width="400" height="600" style="position:absolute;inset:0;opacity:.25">
        <path d="M20 420 Q110 370 200 420 T380 420" fill="none" stroke="${accent}" stroke-width="2.5"/>
        <path d="M20 455 Q110 405 200 455 T380 455" fill="none" stroke="${accent}" stroke-width="2"/>
        <path d="M20 490 Q110 440 200 490 T380 490" fill="none" stroke="${accent}" stroke-width="1.5"/>
        <circle cx="200" cy="145" r="46" fill="none" stroke="${accent}" stroke-width="2"/>
      </svg>`;
    case "geometric":
      return `<svg viewBox="0 0 400 600" width="400" height="600" style="position:absolute;inset:0;opacity:.24">
        <rect x="44" y="44" width="312" height="512" fill="none" stroke="${accent}" stroke-width="2"/>
        <rect x="58" y="58" width="284" height="484" fill="none" stroke="${accent}" stroke-width="1"/>
        <polygon points="200,375 280,455 200,535 120,455" fill="none" stroke="${accent}" stroke-width="2"/>
      </svg>`;
  }
}

async function renderCoversAndPortraits(
  outDir: string,
): Promise<{ covers: Map<string, string>; portraits: Map<string, string> }> {
  await fs.mkdir(outDir, { recursive: true });
  const covers = new Map<string, string>();
  const portraits = new Map<string, string>();

  const browser = await chromium.launch({
    executablePath: EDGE_PATH,
    headless: true,
  });
  try {
    const coverPage = await browser.newPage({
      viewport: { width: 400, height: 600 },
      deviceScaleFactor: 1,
    });

    for (const book of BOOKS) {
      if (!book.cover) continue;
      const authorNames = book.authorKeys
        .map((k) => AUTHORS.find((a) => a.key === k)?.name)
        .filter(Boolean)
        .join(" & ");
      const html = `<!doctype html><html><body style="margin:0;width:400px;height:600px;overflow:hidden;font-family:Georgia,'Times New Roman',serif;">
        <div style="position:relative;width:400px;height:600px;background:linear-gradient(155deg,${book.cover.bg1} 0%,${book.cover.bg2} 100%);color:#f8f5ef;display:flex;flex-direction:column;justify-content:space-between;padding:42px 34px;box-sizing:border-box;">
          ${motifSvg(book.cover.motif, book.cover.accent)}
          <div style="position:relative;z-index:1;display:flex;justify-content:space-between;align-items:center;font-family:system-ui,sans-serif;font-size:12px;letter-spacing:.18em;text-transform:uppercase;color:${book.cover.accent};">
            <span>${escapeHtml(book.publisher ?? "Feylore Press")}</span>
            ${book.cover.seriesBadge ? `<span>${escapeHtml(book.cover.seriesBadge)}</span>` : ""}
          </div>
          <div style="position:relative;z-index:1;text-align:center;margin:auto 0;">
            <div style="width:48px;height:2px;background:${book.cover.accent};margin:0 auto 22px;"></div>
            <h1 style="margin:0;font-size:34px;line-height:1.18;font-weight:700;letter-spacing:.01em;text-shadow:0 2px 14px rgba(0,0,0,.45);">${escapeHtml(book.title)}</h1>
            ${book.subtitle ? `<p style="margin:14px 0 0;font-size:14px;font-style:italic;color:rgba(248,245,239,.82);">${escapeHtml(book.subtitle)}</p>` : ""}
            <div style="width:48px;height:2px;background:${book.cover.accent};margin:24px auto 0;"></div>
          </div>
          <div style="position:relative;z-index:1;text-align:center;font-family:system-ui,sans-serif;font-size:15px;letter-spacing:.16em;text-transform:uppercase;color:${book.cover.accent};font-weight:600;">
            ${escapeHtml(authorNames || "Anonymous")}
          </div>
        </div>
      </body></html>`;
      await coverPage.setContent(html);
      const rel = `covers/${book.slug}.png`;
      const abs = path.join(outDir, rel);
      await fs.mkdir(path.dirname(abs), { recursive: true });
      await coverPage.screenshot({ path: abs, type: "png" });
      covers.set(book.key, rel);
    }

    const portraitPage = await browser.newPage({
      viewport: { width: 320, height: 320 },
      deviceScaleFactor: 1,
    });
    for (const author of AUTHORS) {
      const initials = author.name
        .split(" ")
        .map((p) => p[0])
        .join("");
      const html = `<!doctype html><html><body style="margin:0;width:320px;height:320px;overflow:hidden;">
        <div style="width:320px;height:320px;background:radial-gradient(circle at 30% 25%,${author.bg2},${author.bg1});display:flex;flex-direction:column;align-items:center;justify-content:center;color:${author.accent};font-family:Georgia,serif;">
          <div style="width:184px;height:184px;border-radius:50%;border:2px solid ${author.accent};display:flex;align-items:center;justify-content:center;font-size:74px;font-weight:700;letter-spacing:.04em;background:rgba(0,0,0,.18);">${escapeHtml(initials)}</div>
        </div>
      </body></html>`;
      await portraitPage.setContent(html);
      const rel = `portraits/${author.slug}.png`;
      const abs = path.join(outDir, rel);
      await fs.mkdir(path.dirname(abs), { recursive: true });
      await portraitPage.screenshot({ path: abs, type: "png" });
      portraits.set(author.key, rel);
    }
  } finally {
    await browser.close();
  }
  return { covers, portraits };
}

async function buildMinimalCbz(title: string): Promise<Buffer> {
  const zip = new JSZip();
  // Minimal 1x1 PNG bytes for 3 pages
  const png1x1 = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
    "base64",
  );
  zip.file("001-cover.png", png1x1);
  zip.file("002-plate.png", png1x1);
  zip.file("003-diagram.png", png1x1);
  zip.file(
    "ComicInfo.xml",
    `<ComicInfo><Title>${title}</Title><PageCount>3</PageCount></ComicInfo>`,
  );
  return zip.generateAsync({ type: "nodebuffer" });
}

function buildMinimalPdf(title: string, pages = 12): Buffer {
  const kids = Array.from({ length: pages }, (_, i) => `${3 + i} 0 R`).join(
    " ",
  );
  let pdf = `%PDF-1.4\n1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj\n2 0 obj << /Type /Pages /Kids [${kids}] /Count ${pages} >> endobj\n`;
  for (let i = 0; i < pages; i++) {
    pdf += `${3 + i} 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] >> endobj\n`;
  }
  pdf += `%% Title: ${title}\n%%EOF\n`;
  return Buffer.from(pdf, "utf8");
}

function sha256(buf: Buffer): string {
  return crypto.createHash("sha256").update(buf).digest("hex");
}

async function main() {
  await fs.rm(STORAGE_ROOT, { recursive: true, force: true });
  const managedRoot = path.join(STORAGE_ROOT, "managed");
  const readonlyRoot = path.join(STORAGE_ROOT, "readonly");
  await fs.mkdir(managedRoot, { recursive: true });
  await fs.mkdir(readonlyRoot, { recursive: true });

  const pool = createPool(DATABASE_URL);
  const db = createDb(pool);

  try {
    await applyStartupMigrations(pool);
    await initializeSystemRecords(db);

    const passwordHash = await hash(ACCEPT_PASSWORD);
    const roles = await db.select().from(schema.roles);
    const roleId = (name: string) => {
      const r = roles.find((x) => x.name === name);
      if (!r) throw new Error(`Missing role ${name}`);
      return r.id;
    };

    const adminId = generateId();
    const memberId = generateId();
    const kidId = generateId();

    await db.insert(schema.users).values([
      {
        id: adminId,
        email: "admin@feylore.local",
        username: "admin",
        displayName: "Allison (Admin)",
        passwordHash,
      },
      {
        id: memberId,
        email: "reader@feylore.local",
        username: "elena",
        displayName: "Elena Vance",
        passwordHash,
      },
      {
        id: kidId,
        email: "kid@feylore.local",
        username: "milo",
        displayName: "Milo",
        passwordHash,
      },
    ]);

    await db.insert(schema.userRoles).values([
      { userId: adminId, roleId: roleId("admin") },
      { userId: memberId, roleId: roleId("member") },
      { userId: kidId, roleId: roleId("kid") },
    ]);

    // Enable physical media management in instance config so physical flows are active
    await db
      .insert(schema.systemSettings)
      .values({
        key: "physical_media.enabled",
        value: { enabled: true },
      })
      .onConflictDoUpdate({
        target: schema.systemSettings.key,
        set: { value: { enabled: true } },
      });

    const managedStorageId = generateId();
    const readonlyStorageId = generateId();
    await db.insert(schema.storageLocations).values([
      {
        id: managedStorageId,
        name: "Curated Books Library",
        kind: "managed",
        rootPath: managedRoot,
        operations: { write: true, move: true, delete: true, hardlink: false },
      },
      {
        id: readonlyStorageId,
        name: "Archival Read-Only Vault",
        kind: "read_only",
        rootPath: readonlyRoot,
        processingEnabled: false,
        operations: {
          write: false,
          move: false,
          delete: false,
          hardlink: false,
        },
      },
    ]);

    const { covers, portraits } = await renderCoversAndPortraits(managedRoot);

    async function registerFile(
      storageLocationId: string,
      root: string,
      relativePath: string,
      mediaType: string,
      bytes?: Buffer,
    ): Promise<string> {
      const abs = path.join(root, relativePath);
      await fs.mkdir(path.dirname(abs), { recursive: true });
      const data = bytes ?? (await fs.readFile(abs));
      if (bytes) await fs.writeFile(abs, bytes);
      const id = generateId();
      await db.insert(schema.files).values({
        id,
        storageLocationId,
        relativePath,
        size: data.length,
        mediaType,
        checksum: sha256(data),
      });
      return id;
    }

    // Seed People (canonical Authors)
    const authorIdByKey = new Map<string, string>();
    for (const a of AUTHORS) {
      const portraitRel = portraits.get(a.key);
      const photoFileId = portraitRel
        ? await registerFile(
            managedStorageId,
            managedRoot,
            portraitRel,
            "image/png",
          )
        : null;
      await db.insert(schema.people).values({
        id: a.id,
        slug: a.slug,
        entityType: "person",
        name: a.name,
        sortName: a.sortName,
        bio: a.bio,
        photoFileId,
      });
      authorIdByKey.set(a.key, a.id);
    }

    // Seed Series
    const seriesIdByKey = new Map<string, string>();
    for (const s of SERIES_SPECS) {
      await db.insert(schema.bookSeries).values({
        id: s.id,
        name: s.name,
        description: s.description,
      });
      seriesIdByKey.set(s.key, s.id);
    }

    // Seed Custom Metadata Field Definitions (item, series, file)
    const cfMoodId = generateId();
    const cfAcquisitionId = generateId();
    const cfSeriesArcId = generateId();
    const cfEditionBindingId = generateId();
    const cfFileSourceId = generateId();

    await db.insert(schema.metadataCustomFields).values([
      {
        id: cfMoodId,
        mediaModule: "books",
        entityType: "item",
        fieldKey: "reading_mood",
        displayName: "Reading Mood",
        fieldType: "select",
        description: "Primary atmosphere for shelf discovery",
        sortOrder: 0,
      },
      {
        id: cfAcquisitionId,
        mediaModule: "books",
        entityType: "item",
        fieldKey: "acquisition_source",
        displayName: "Acquisition Source",
        fieldType: "text",
        description: "Where this work was acquired",
        sortOrder: 1,
      },
      {
        id: cfSeriesArcId,
        mediaModule: "books",
        entityType: "series",
        fieldKey: "arc_status",
        displayName: "Arc Status",
        fieldType: "text",
        description: "Completion status of the story arc",
        sortOrder: 0,
      },
      {
        id: cfEditionBindingId,
        mediaModule: "books",
        entityType: "edition",
        fieldKey: "collector_binding",
        displayName: "Binding & Print Run",
        fieldType: "text",
        description: "Binding notes or print run details for this edition",
        sortOrder: 0,
      },
      {
        id: cfFileSourceId,
        mediaModule: "books",
        entityType: "file",
        fieldKey: "digitization_note",
        displayName: "Digitization Note",
        fieldType: "text",
        description: "Source or formatting note for this digital file",
        sortOrder: 0,
      },
    ]);

    await db.insert(schema.metadataCustomFieldOptions).values([
      {
        id: generateId(),
        fieldId: cfMoodId,
        optionKey: "atmospheric",
        label: "Atmospheric",
        sortOrder: 0,
      },
      {
        id: generateId(),
        fieldId: cfMoodId,
        optionKey: "adventurous",
        label: "Adventurous",
        sortOrder: 1,
      },
      {
        id: generateId(),
        fieldId: cfMoodId,
        optionKey: "cozy",
        label: "Cozy",
        sortOrder: 2,
      },
      {
        id: generateId(),
        fieldId: cfMoodId,
        optionKey: "reflective",
        label: "Reflective",
        sortOrder: 3,
      },
    ]);

    // Seed Books, WEM, Representations, Files, Metadata, User State
    const scenarioMap: Record<
      string,
      { id: string; slug: string; title: string; representationIds: string[] }
    > = {};
    const bookIdsForShelves: string[] = [];

    for (let idx = 0; idx < BOOKS.length; idx++) {
      const spec = BOOKS[idx]!;
      const coverRel = covers.get(spec.key);
      const coverFileId = coverRel
        ? await registerFile(
            managedStorageId,
            managedRoot,
            coverRel,
            "image/png",
          )
        : null;

      await db.insert(schema.books).values({
        id: spec.id,
        slug: spec.slug,
        slugStatus: "canonical",
        title: spec.title,
        subtitle: spec.subtitle ?? null,
        description: spec.description ?? null,
        coverFileId,
      });
      bookIdsForShelves.push(spec.id);

      // Authors + canonical person_credits
      for (let aIdx = 0; aIdx < spec.authorKeys.length; aIdx++) {
        const aKey = spec.authorKeys[aIdx]!;
        const author = AUTHORS.find((x) => x.key === aKey)!;
        await db.insert(schema.bookAuthors).values({
          id: generateId(),
          bookId: spec.id,
          name: author.name,
          peopleId: author.id,
          sortOrder: aIdx,
        });
        await db
          .insert(schema.personCredits)
          .values({
            id: generateId(),
            peopleId: author.id,
            targetType: "book",
            targetId: spec.id,
            role: "author",
            sortOrder: aIdx,
          })
          .onConflictDoNothing();
      }

      // Genres & Tags
      for (const genre of spec.genres) {
        await db
          .insert(schema.bookGenres)
          .values({ id: generateId(), bookId: spec.id, name: genre });
      }
      for (const tag of spec.tags) {
        await db
          .insert(schema.bookTags)
          .values({ id: generateId(), bookId: spec.id, name: tag });
      }

      // Series membership
      if (spec.seriesKey) {
        const seriesId = seriesIdByKey.get(spec.seriesKey)!;
        await db.insert(schema.bookSeriesMembers).values({
          id: generateId(),
          seriesId,
          bookId: spec.id,
          position: spec.seriesPosition ?? null,
        });
      }

      // Library membership for admin and reader (except physical-only which only has holding!)
      if (spec.formats && spec.formats.length > 0) {
        const addedAt = new Date(Date.UTC(2026, 10, 1 + idx, 12, 0, 0));
        await db.insert(schema.libraryMemberships).values([
          {
            id: generateId(),
            userId: adminId,
            targetType: "book",
            targetId: spec.id,
            addedAt,
          },
          {
            id: generateId(),
            userId: memberId,
            targetType: "book",
            targetId: spec.id,
            addedAt,
          },
        ]);
      }

      // Canonical bibliographic metadata record
      if (
        spec.publisher ||
        spec.publicationDate ||
        spec.language ||
        spec.pageCount ||
        spec.isbn13
      ) {
        await db.insert(schema.metadataRecords).values({
          id: generateId(),
          providerKey: "curated_fixture",
          externalId: spec.isbn13 ?? spec.id,
          subjectType: "book",
          subjectId: spec.id,
          payload: {
            title: spec.title,
            subtitle: spec.subtitle,
            description: spec.description,
            publisher: spec.publisher,
            publicationDate: spec.publicationDate,
            language: spec.language ?? "en",
            pageCount: spec.pageCount,
            isbn13: spec.isbn13,
            isbn10: spec.isbn10,
          },
        });
      }

      // WEM + Representations + Files
      const expressionId = generateId();
      await db.insert(schema.creativeWorkExpressions).values({
        id: expressionId,
        workType: "book",
        workId: spec.id,
        label: "English text",
      });

      const manifestationsByLabel = new Map<string, string>();
      const repIds: string[] = [];

      for (let fIdx = 0; fIdx < (spec.formats?.length ?? 0); fIdx++) {
        const fmt = spec.formats![fIdx]!;
        const mLabel = fmt.editionLabel ?? "Standard Edition";
        let manifestationId = manifestationsByLabel.get(mLabel);
        if (!manifestationId) {
          manifestationId = generateId();
          await db.insert(schema.creativeWorkManifestations).values({
            id: manifestationId,
            expressionId,
            label: mLabel,
            externalIdType: fmt.isbn13 ? "isbn13" : null,
            externalId: fmt.isbn13 ?? null,
          });
          manifestationsByLabel.set(mLabel, manifestationId);

          if (fmt.isbn13) {
            await db.insert(schema.creativeWorkIdentifiers).values({
              id: generateId(),
              subjectType: "manifestation",
              subjectId: manifestationId,
              identifierType: "isbn_13",
              value: fmt.isbn13,
              source: "manual",
            });
          }
          if (spec.publisher || spec.publicationDate || spec.pageCount) {
            const edOverrides: Array<{ field: string; value: unknown }> = [];
            if (spec.publisher)
              edOverrides.push({ field: "publisher", value: spec.publisher });
            if (spec.publicationDate)
              edOverrides.push({
                field: "publicationDate",
                value: spec.publicationDate,
              });
            if (spec.pageCount)
              edOverrides.push({ field: "pageCount", value: spec.pageCount });
            edOverrides.push({
              field: "physicalFormat",
              value: fmt.editionLabel ?? fmt.format.toUpperCase(),
            });
            await db.insert(schema.fieldOverrides).values(
              edOverrides.map((ov) => ({
                id: generateId(),
                subjectType: "manifestation",
                subjectId: manifestationId,
                field: ov.field,
                value: ov.value,
                setByUserId: adminId,
              })),
            );
          }
          if (spec.scenario === "multiple_editions") {
            await db.insert(schema.customFieldValues).values({
              id: generateId(),
              fieldId: cfEditionBindingId,
              subjectId: manifestationId,
              value:
                fIdx === 0
                  ? "First Digital Release (DRM-free)"
                  : "10th Anniversary Illustrated Edition (Foil Jacket)",
              setByUserId: adminId,
            });
          }
        }

        const repId = generateId();
        repIds.push(repId);
        await db.insert(schema.representations).values({
          id: repId,
          manifestationId,
          format: fmt.format,
          domainModule: "books",
          unavailableAt: fmt.unavailable
            ? new Date("2026-12-01T10:00:00Z")
            : null,
        });

        const storageId = fmt.readOnly ? readonlyStorageId : managedStorageId;
        const rootDir = fmt.readOnly ? readonlyRoot : managedRoot;
        const ext = fmt.format;
        const relPath = `books/${spec.slug}/${spec.slug}-${fIdx + 1}.${ext}`;
        let bytes: Buffer;
        let mediaType: string;
        if (fmt.format === "epub") {
          bytes = await buildMinimalEpub({
            title: spec.title,
            author:
              spec.authorKeys
                .map((k) => AUTHORS.find((a) => a.key === k)?.name)
                .filter(Boolean)
                .join(", ") || "Unknown",
          });
          mediaType = "application/epub+zip";
        } else if (fmt.format === "pdf") {
          bytes = buildMinimalPdf(spec.title, spec.pageCount ?? 12);
          mediaType = "application/pdf";
        } else if (fmt.format === "cbz") {
          bytes = await buildMinimalCbz(spec.title);
          mediaType = "application/vnd.comicbook+zip";
        } else {
          bytes = Buffer.from(`BOOKMOBI\0\0${spec.title}`, "utf8");
          mediaType = "application/x-mobipocket-ebook";
        }

        const fileId = await registerFile(
          storageId,
          rootDir,
          relPath,
          mediaType,
          bytes,
        );
        await db.insert(schema.representationFiles).values({
          representationId: repId,
          fileId,
          role: "content",
          sortOrder: 0,
        });

        if (fmt.format === "epub") {
          await db.insert(schema.fileTechnicalMetadata).values({
            id: generateId(),
            fileId,
            extractor: "epub-opf",
            payload: {
              epubVersion: "3.3",
              mediaOverlays: Boolean(fmt.mediaOverlays),
              layout: "reflowable",
              language: spec.language ?? "en",
              hasNavigation: true,
              readingDirection: "ltr",
              validationStatus: "valid",
              drmStatus: "none",
            },
          });
        }

        if (spec.key === "lantern-1" && fIdx === 0) {
          await db.insert(schema.customFieldValues).values({
            id: generateId(),
            fieldId: cfFileSourceId,
            subjectId: fileId,
            value: "Publisher direct DRM-free EPUB 3.3",
            setByUserId: adminId,
          });
        }
      }

      // Physical holdings & copies
      if (spec.physicalCopies && spec.physicalCopies.length > 0) {
        const holdingId = generateId();
        await db.insert(schema.physicalHoldings).values({
          id: holdingId,
          userId: adminId,
          workType: "book",
          workId: spec.id,
          manifestationId: manifestationsByLabel.values().next().value ?? null,
        });
        for (const c of spec.physicalCopies) {
          const copyId = generateId();
          await db.insert(schema.physicalCopies).values({
            id: copyId,
            holdingId,
            format: c.format,
            edition: c.edition,
            location: c.location,
            condition: c.condition,
            isSigned: Boolean(c.isSigned),
            signer: c.signer ?? null,
          });
          if (c.loanedTo) {
            await db.insert(schema.physicalCopyLoans).values({
              id: generateId(),
              copyId,
              borrowerName: c.loanedTo,
              lentAt: new Date("2026-11-28T15:00:00Z"),
              expectedReturnAt: new Date("2026-12-28T15:00:00Z"),
            });
          }
        }
      }

      // Linked Audiobook for lantern-1
      if (spec.linkedAudiobook) {
        const audioId = "ab0001";
        const audioSlug = "the-lantern-of-veren-audiobook";
        await db.insert(schema.audiobooks).values({
          id: audioId,
          slug: audioSlug,
          slugStatus: "canonical",
          title: `${spec.title} (Unabridged Audio)`,
          description: spec.description ?? null,
          coverFileId,
        });
        await db.insert(schema.audiobookAuthors).values({
          id: generateId(),
          audiobookId: audioId,
          name: "Clara Vance",
          peopleId: "au0001",
          sortOrder: 0,
        });
        await db.insert(schema.audiobookNarrators).values({
          id: generateId(),
          audiobookId: audioId,
          name: "Eleanor Hart",
          sortOrder: 0,
        });
        const abExpr = generateId();
        const abManif = generateId();
        const abRep = generateId();
        await db.insert(schema.creativeWorkExpressions).values({
          id: abExpr,
          workType: "audiobook",
          workId: audioId,
          label: "Unabridged narration",
        });
        await db.insert(schema.creativeWorkManifestations).values({
          id: abManif,
          expressionId: abExpr,
          label: "MP3 Audio Edition",
        });
        await db.insert(schema.representations).values({
          id: abRep,
          manifestationId: abManif,
          format: "mp3",
          domainModule: "audiobooks",
        });
        const mp3Bytes = buildTaggedMp3(spec.title, {
          album: spec.title,
          track: 1,
          disc: 1,
        });
        const mp3FileId = await registerFile(
          managedStorageId,
          managedRoot,
          `audiobooks/${audioSlug}/part-01.mp3`,
          "audio/mpeg",
          mp3Bytes,
        );
        await db.insert(schema.representationFiles).values({
          representationId: abRep,
          fileId: mp3FileId,
          role: "content",
          sortOrder: 0,
        });
        await db.insert(schema.libraryMemberships).values([
          {
            id: generateId(),
            userId: adminId,
            targetType: "audiobook",
            targetId: audioId,
          },
          {
            id: generateId(),
            userId: memberId,
            targetType: "audiobook",
            targetId: audioId,
          },
        ]);
        await db.insert(schema.creativeWorkRelationships).values({
          id: generateId(),
          sourceType: "book",
          sourceId: spec.id,
          targetType: "audiobook",
          targetId: audioId,
          relationshipType: "related_edition",
        });
      }

      // User state (admin) — favorites, ratings, reading status, progress, sessions, bookmarks, annotations, journal
      if (spec.favorite) {
        await db.insert(schema.userFavorites).values({
          userId: adminId,
          subjectType: "book",
          subjectId: spec.id,
        });
      }
      if (spec.rating) {
        await db.insert(schema.userRatings).values({
          userId: adminId,
          subjectType: "book",
          subjectId: spec.id,
          rating: spec.rating,
        });
      }
      if (spec.readingStatus && spec.readingStatus !== "unread") {
        const occId = generateId();
        const startedAt = new Date(Date.UTC(2026, 10, 5 + idx, 19, 0, 0));
        const finishedAt =
          spec.readingStatus === "finished"
            ? new Date(Date.UTC(2026, 10, 12 + idx, 21, 30, 0))
            : null;
        await db.insert(schema.readingOccurrences).values({
          id: occId,
          userId: adminId,
          workType: "book",
          workId: spec.id,
          representationId: repIds[0] ?? null,
          status:
            spec.readingStatus === "finished"
              ? "completed"
              : spec.readingStatus,
          startedAt,
          completedAt: finishedAt,
        });
        await db.insert(schema.workReadingRecords).values({
          id: generateId(),
          userId: adminId,
          workType: "book",
          workId: spec.id,
          status: spec.readingStatus,
          currentOccurrenceId: occId,
        });

        if (repIds[0] && spec.progressPct !== undefined) {
          const prog = spec.progressPct / 100;
          await db.insert(schema.readingProgress).values({
            id: generateId(),
            userId: adminId,
            representationId: repIds[0],
            workType: "book",
            workId: spec.id,
            locatorJson: {
              type: "epub",
              href: "OEBPS/chapter1.xhtml",
              progression: prog,
              totalProgression: prog,
              title: prog >= 1 ? "Epilogue" : "Chapter 7 — The Tidal Vault",
            },
            completedAt: finishedAt,
          });
        }
      }

      // Rich reading sessions, bookmarks, annotations & journal entries on primary flagship books
      if ((spec.key === "lantern-1" || spec.key === "lantern-4") && repIds[0]) {
        const baseDay = spec.key === "lantern-1" ? 1 : 10;
        for (let sIdx = 0; sIdx < 4; sIdx++) {
          const startedAt = new Date(
            Date.UTC(2026, 11, baseDay + sIdx, 20, 0, 0),
          );
          const durationSec = 1440 + sIdx * 420;
          const endedAt = new Date(startedAt.getTime() + durationSec * 1000);
          await db.insert(schema.readingSessions).values({
            id: generateId(),
            userId: adminId,
            representationId: repIds[0],
            startedAt,
            endedAt,
            activeDuration: durationSec,
            startingLocatorJson: {
              type: "epub",
              href: "OEBPS/chapter1.xhtml",
              progression: sIdx * 0.16,
            },
            endingLocatorJson: {
              type: "epub",
              href: "OEBPS/chapter1.xhtml",
              progression: Math.min(1, (sIdx + 1) * 0.16),
            },
            status: "qualified",
            qualifiedAt: endedAt,
            lastHeartbeatAt: endedAt,
          });
        }

        await db.insert(schema.userBookmarks).values({
          id: generateId(),
          userId: adminId,
          subjectType: "book",
          subjectId: spec.id,
          representationId: repIds[0],
          label: "The harbour treaty map",
          locatorJson: {
            type: "epub",
            href: "OEBPS/chapter1.xhtml",
            progression: 0.28,
            totalProgression: 0.28,
            title: "Chapter 3 — The Salt Ledger",
          },
        });

        await db.insert(schema.userAnnotations).values({
          id: generateId(),
          userId: adminId,
          subjectType: "book",
          subjectId: spec.id,
          representationId: repIds[0],
          highlightText:
            "Every lantern in Veren remembers the hand that first lit its wick.",
          note: "Recurring motif tying the guild treaty back to the harbour founders.",
          color: "amber",
          locatorJson: {
            type: "epub",
            href: "OEBPS/chapter1.xhtml",
            progression: 0.44,
            totalProgression: 0.44,
            title: "Chapter 5 — Harbour Lights",
          },
        });

        await db.insert(schema.journalEntries).values({
          id: generateId(),
          userId: adminId,
          subjectType: "book",
          subjectId: spec.id,
          representationId: repIds[0],
          kind: "note",
          content:
            "The pacing in the second act balances atmospheric worldbuilding with the investigation beautifully.",
        });

        await db.insert(schema.customFieldValues).values([
          {
            id: generateId(),
            fieldId: cfMoodId,
            subjectId: spec.id,
            value: "atmospheric",
            setByUserId: adminId,
          },
          {
            id: generateId(),
            fieldId: cfAcquisitionId,
            subjectId: spec.id,
            value: "Independent Bookshop",
            setByUserId: adminId,
          },
        ]);
      }

      if (spec.scenario) {
        scenarioMap[spec.scenario] = {
          id: spec.id,
          slug: spec.slug,
          title: spec.title,
          representationIds: repIds,
        };
      }
    }

    // Series custom field value
    await db.insert(schema.customFieldValues).values({
      id: generateId(),
      fieldId: cfSeriesArcId,
      subjectId: SERIES_SPECS[0]!.id,
      value: "5-volume completed first arc",
      setByUserId: adminId,
    });

    // Independent Series & Author favorites + release tracking
    await db.insert(schema.userFavorites).values([
      {
        userId: adminId,
        subjectType: "book_series",
        subjectId: SERIES_SPECS[0]!.id,
      },
      {
        userId: adminId,
        subjectType: "book_series",
        subjectId: SERIES_SPECS[2]!.id,
      },
      {
        userId: adminId,
        subjectType: "person",
        subjectId: AUTHORS[0]!.id,
      },
    ]);
    await db.insert(schema.userReleaseTracks).values([
      {
        id: generateId(),
        userId: adminId,
        subjectType: "book_series",
        subjectId: SERIES_SPECS[0]!.id,
      },
      {
        id: generateId(),
        userId: adminId,
        subjectType: "book_series",
        subjectId: SERIES_SPECS[1]!.id,
      },
      {
        id: generateId(),
        userId: adminId,
        subjectType: "person",
        subjectId: AUTHORS[0]!.id,
      },
    ]);

    // Seed two Shelves for Books Landing / Library shelf integration
    const shelfFavoritesId = generateId();
    const shelfWinterId = generateId();
    await db.insert(schema.shelves).values([
      {
        id: shelfFavoritesId,
        ownerUserId: adminId,
        name: "Atmospheric Favorites",
        description:
          "Lantern-lit fantasy, maritime mysteries, and quiet bookish reads.",
        kind: "basic",
        visibility: "private",
        scope: "books",
      },
      {
        id: shelfWinterId,
        ownerUserId: adminId,
        name: "Winter Reading List",
        description: "Cozy and wintry picks queued for the season.",
        kind: "basic",
        visibility: "private",
        scope: "books",
      },
    ]);
    await db.insert(schema.shelfItems).values([
      {
        shelfId: shelfFavoritesId,
        subjectType: "book",
        subjectId: "bk0001",
        sortOrder: 0,
      },
      {
        shelfId: shelfFavoritesId,
        subjectType: "book",
        subjectId: "bk0003",
        sortOrder: 1,
      },
      {
        shelfId: shelfFavoritesId,
        subjectType: "book",
        subjectId: "bk0006",
        sortOrder: 2,
      },
      {
        shelfId: shelfFavoritesId,
        subjectType: "book",
        subjectId: "bk0018",
        sortOrder: 3,
      },
      {
        shelfId: shelfWinterId,
        subjectType: "book",
        subjectId: "bk0004",
        sortOrder: 0,
      },
      {
        shelfId: shelfWinterId,
        subjectType: "book",
        subjectId: "bk0012",
        sortOrder: 1,
      },
      {
        shelfId: shelfWinterId,
        subjectType: "book",
        subjectId: "bk0014",
        sortOrder: 2,
      },
    ]);

    const manifest = {
      seededAt: new Date().toISOString(),
      database: DATABASE_URL.replace(/\/\/[^@]+@/, "//***@"),
      storageRoot: STORAGE_ROOT,
      users: {
        admin: { email: "admin@feylore.local", username: "admin" },
        member: { email: "reader@feylore.local", username: "elena" },
        kid: { email: "kid@feylore.local", username: "milo" },
      },
      series: SERIES_SPECS.map((s) => ({ id: s.id, name: s.name, key: s.key })),
      authors: AUTHORS.map((a) => ({ id: a.id, slug: a.slug, name: a.name })),
      scenarios: scenarioMap,
      totalBooks: BOOKS.length,
    };

    await fs.writeFile(
      path.join(STORAGE_ROOT, "fixture-manifest.json"),
      JSON.stringify(manifest, null, 2),
      "utf8",
    );
    console.log(
      `Seeded ${BOOKS.length} curated books, ${SERIES_SPECS.length} series, ${AUTHORS.length} authors into ${STORAGE_ROOT}`,
    );
  } finally {
    await pool.end();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
