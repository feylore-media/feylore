import { orderEntrySchema, type OrderEntryInput } from "./orders.js";
import type { WorkSubjectType } from "./subject.js";

export interface PlainTextOrderIssue {
  line: number;
  message: string;
}

export interface PlainTextOrderParseResult {
  entries: OrderEntryInput[];
  issues: PlainTextOrderIssue[];
}

const DOMAIN_ALIASES: Record<string, WorkSubjectType> = {
  comic: "comic",
  comics: "comic",
  book: "book",
  books: "book",
  audiobook: "audiobook",
  "audio book": "audiobook",
  podcast: "podcast",
  "podcast episode": "podcast_episode",
  album: "album",
  track: "track",
  song: "track",
  artist: "artist",
  movie: "movie",
  film: "movie",
  tv: "show",
  television: "show",
  show: "show",
  "tv episode": "tv_episode",
  episode: "tv_episode",
  photo: "photo",
  ttrpg: "ttrpg",
};

const DOMAIN_LABELS: Record<WorkSubjectType, string> = {
  book: "Book",
  comic: "Comic",
  audiobook: "Audiobook",
  podcast: "Podcast",
  podcast_episode: "Podcast episode",
  album: "Album",
  track: "Track",
  artist: "Artist",
  movie: "Movie",
  show: "TV",
  tv_episode: "TV episode",
  photo: "Photo",
  ttrpg: "TTRPG",
};

export function parsePlainTextOrder(text: string): PlainTextOrderParseResult {
  const entries: OrderEntryInput[] = [];
  const issues: PlainTextOrderIssue[] = [];
  if (new TextEncoder().encode(text).byteLength > 1_000_000) {
    return {
      entries,
      issues: [{ line: 1, message: "Order text exceeds the 1 MB limit" }],
    };
  }
  const lines = text.replace(/^\uFEFF/, "").split(/\r?\n/);
  if (lines.length > 10_000) {
    return {
      entries,
      issues: [{ line: 10_001, message: "Order text exceeds 10,000 lines" }],
    };
  }

  for (const [index, rawLine] of lines.entries()) {
    const lineNumber = index + 1;
    const line = rawLine
      .trim()
      .replace(/^(?:\d+[.)]\s*|[-*+]\s+)/, "")
      .trim();
    if (!line) continue;

    const parts = line.split("|").map((part) => part.trim());
    if (parts.length > 3) {
      issues.push({
        line: lineNumber,
        message: "Use title | domain | release year",
      });
      continue;
    }

    const title = parts[0];
    if (!title) {
      issues.push({ line: lineNumber, message: "A title is required" });
      continue;
    }

    const entry: Record<string, unknown> = { title };
    const episodeReference = parts[2]?.match(/^S(\d{1,3})E(\d{1,4})$/i);
    if (parts[1]) {
      const domain = DOMAIN_ALIASES[parts[1].toLowerCase()];
      if (!domain) {
        issues.push({
          line: lineNumber,
          message: `Unknown media domain: ${parts[1]}`,
        });
        continue;
      }
      entry.domain =
        domain === "show" && episodeReference ? "tv_episode" : domain;
    }

    if (episodeReference) {
      if (entry.domain !== "tv_episode") {
        issues.push({
          line: lineNumber,
          message: "Season and episode numbers require the TV domain",
        });
        continue;
      }
      entry.seasonNumber = Number(episodeReference[1]);
      entry.episodeNumber = Number(episodeReference[2]);
    } else if (parts[2] && /^\d{4}$/.test(parts[2])) {
      const releaseYear = Number(parts[2]);
      if (releaseYear < 1 || releaseYear > 9999) {
        issues.push({
          line: lineNumber,
          message: "Release year must be between 1 and 9999",
        });
        continue;
      }
      entry.releaseYear = releaseYear;
    } else if (parts[2]) {
      issues.push({
        line: lineNumber,
        message: "Release year must be a four-digit year",
      });
      continue;
    }

    const parsed = orderEntrySchema.safeParse(entry);
    if (!parsed.success) {
      issues.push({ line: lineNumber, message: "Invalid media reference" });
      continue;
    }
    entries.push(parsed.data);
  }
  return { entries, issues };
}

export function formatPlainTextOrder(entries: OrderEntryInput[]): string {
  return entries
    .map((entry) => {
      const parts = [entry.title];
      if (entry.domain) {
        parts.push(
          entry.domain === "tv_episode" &&
            entry.seasonNumber &&
            entry.episodeNumber
            ? "TV"
            : DOMAIN_LABELS[entry.domain],
        );
      }
      if (entry.seasonNumber && entry.episodeNumber) {
        parts.push(
          `S${String(entry.seasonNumber).padStart(2, "0")}E${String(entry.episodeNumber).padStart(2, "0")}`,
        );
      } else if (entry.releaseYear) {
        parts.push(String(entry.releaseYear));
      }
      return parts.join(" | ");
    })
    .join("\n");
}
