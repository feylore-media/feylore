import { and, eq, ilike, isNull } from "drizzle-orm";
import type { Database } from "../../db/client.js";
import * as schema from "../../db/schema.js";
import type { MoviesService } from "../movies/service.js";
import type { UserStateService } from "../user-state/service.js";
import type { VideoDomainService } from "./domain-service.js";

export type LetterboxdCsvKind = "diary" | "watched" | "watchlist" | "ratings";

export interface LetterboxdRow {
  date?: string;
  name: string;
  year?: string;
  letterboxdUri?: string;
  rating?: number;
  rewatch?: boolean;
  watchedDate?: string;
  tags?: string;
}

/**
 * Minimal RFC-4180 CSV parser supporting quoted fields, embedded commas, and escaped quotes.
 */
export function parseCsvTable(csv: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let inQuotes = false;
  const input = csv.replace(/^\uFEFF/, "");

  for (let i = 0; i < input.length; i++) {
    const ch = input[i]!;
    if (inQuotes) {
      if (ch === '"') {
        if (input[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ",") {
      row.push(field);
      field = "";
    } else if (ch === "\r") {
      if (input[i + 1] === "\n") i++;
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
    } else if (ch === "\n") {
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
    } else {
      field += ch;
    }
  }
  if (field.length > 0 || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  return rows.filter((r) => r.some((cell) => cell.trim().length > 0));
}

export function parseLetterboxdCsv(csv: string): LetterboxdRow[] {
  const table = parseCsvTable(csv);
  if (table.length < 2) return [];
  const headers = table[0]!.map((h) => h.trim().toLowerCase());
  const idx = (name: string) => headers.indexOf(name);

  const nameIdx = idx("name");
  if (nameIdx < 0) return [];
  const dateIdx = idx("date");
  const yearIdx = idx("year");
  const uriIdx = idx("letterboxd uri");
  const ratingIdx = idx("rating");
  const rewatchIdx = idx("rewatch");
  const watchedDateIdx = idx("watched date");
  const tagsIdx = idx("tags");

  const out: LetterboxdRow[] = [];
  for (let r = 1; r < table.length; r++) {
    const cols = table[r]!;
    const name = (cols[nameIdx] ?? "").trim();
    if (!name) continue;
    const ratingRaw = ratingIdx >= 0 ? (cols[ratingIdx] ?? "").trim() : "";
    const parsedRating = ratingRaw ? Number(ratingRaw) : undefined;
    const rewatchRaw =
      rewatchIdx >= 0 ? (cols[rewatchIdx] ?? "").trim().toLowerCase() : "";

    out.push({
      name,
      date:
        dateIdx >= 0 ? (cols[dateIdx] ?? "").trim() || undefined : undefined,
      year:
        yearIdx >= 0 ? (cols[yearIdx] ?? "").trim() || undefined : undefined,
      letterboxdUri:
        uriIdx >= 0 ? (cols[uriIdx] ?? "").trim() || undefined : undefined,
      rating:
        parsedRating && Number.isFinite(parsedRating) && parsedRating > 0
          ? Math.min(5, Math.max(0.5, parsedRating))
          : undefined,
      rewatch: rewatchRaw === "yes" || rewatchRaw === "true",
      watchedDate:
        watchedDateIdx >= 0
          ? (cols[watchedDateIdx] ?? "").trim() || undefined
          : undefined,
      tags:
        tagsIdx >= 0 ? (cols[tagsIdx] ?? "").trim() || undefined : undefined,
    });
  }
  return out;
}

function escapeCsvCell(value: string | number | null | undefined): string {
  const s = value == null ? "" : String(value);
  if (/[",\r\n]/.test(s)) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

export async function importLetterboxdCsv(deps: {
  db: Database;
  movies: MoviesService;
  userState: UserStateService;
  videoDomain: VideoDomainService;
  userId: string;
  kind: LetterboxdCsvKind;
  csv: string;
}): Promise<{
  importedRows: number;
  createdMovies: number;
  loggedWatches: number;
  updatedRatings: number;
  addedWatchlist: number;
}> {
  const rows = parseLetterboxdCsv(deps.csv);
  let createdMovies = 0;
  let loggedWatches = 0;
  let updatedRatings = 0;
  let addedWatchlist = 0;

  for (const row of rows) {
    // Match existing movie by title (+ optional release year) or create fileless catalog entry
    const candidates = await deps.db
      .select()
      .from(schema.movies)
      .where(ilike(schema.movies.title, row.name))
      .limit(10);

    let movie = candidates.find(
      (m) => !row.year || m.releaseDate?.startsWith(row.year),
    );
    if (!movie) {
      const id = await deps.movies.createMovie({
        title: row.name,
        releaseDate: row.year ? `${row.year}-01-01` : undefined,
      });
      movie = await deps.movies.getMovie(id);
      createdMovies++;
    }

    if (deps.kind === "watchlist") {
      await deps.videoDomain.upsertPlannedItem(deps.userId, "movie", movie.id, {
        intent: "planned",
        notes: row.letterboxdUri ? `Letterboxd: ${row.letterboxdUri}` : null,
      });
      addedWatchlist++;
      continue;
    }

    if (row.rating !== undefined) {
      await deps.userState.setRating(
        deps.userId,
        "movie",
        movie.id,
        row.rating,
        {
          sourceScale: "5_star_half",
          sourceValue: row.rating,
          externalProvenance: {
            provider: "letterboxd",
            originalValue: row.rating,
            originalScale: "5_star_half",
            syncedAt: new Date().toISOString(),
          },
          preserveMorePreciseLocal: true,
        },
      );
      updatedRatings++;
    }

    if (deps.kind === "diary" || deps.kind === "watched") {
      const dateStr = row.watchedDate ?? row.date;
      const watchedAt =
        dateStr && /^\d{4}-\d{2}-\d{2}/.test(dateStr)
          ? new Date(`${dateStr.slice(0, 10)}T12:00:00.000Z`).toISOString()
          : undefined;
      await deps.videoDomain.logWatchOccurrence(
        deps.userId,
        "movie",
        movie.id,
        {
          watchedAt,
          isRewatch: row.rewatch,
          source: "import",
          notes: row.tags ? `Letterboxd tags: ${row.tags}` : null,
          markCompleted: true,
        },
      );
      loggedWatches++;
    }
  }

  return {
    importedRows: rows.length,
    createdMovies,
    loggedWatches,
    updatedRatings,
    addedWatchlist,
  };
}

export async function exportLetterboxdCsv(deps: {
  db: Database;
  videoDomain: VideoDomainService;
  userId: string;
  kind: "diary" | "watchlist" | "ratings";
}): Promise<string> {
  if (deps.kind === "watchlist") {
    const items = await deps.videoDomain.listPlannedItems(deps.userId, {
      intent: "planned",
      subjectType: "movie",
    });
    const lines = ["Date,Name,Year,Letterboxd URI"];
    for (const item of items) {
      const movie = await deps.db.query.movies.findFirst({
        where: eq(schema.movies.id, item.subjectId),
      });
      if (!movie) continue;
      lines.push(
        [
          item.addedAt.slice(0, 10),
          movie.title,
          movie.releaseDate?.slice(0, 4) ?? "",
          "",
        ]
          .map(escapeCsvCell)
          .join(","),
      );
    }
    return `${lines.join("\n")}\n`;
  }

  if (deps.kind === "ratings") {
    const ratings = await deps.db
      .select()
      .from(schema.userRatings)
      .where(
        and(
          eq(schema.userRatings.userId, deps.userId),
          eq(schema.userRatings.subjectType, "movie"),
        ),
      );
    const lines = ["Date,Name,Year,Letterboxd URI,Rating"];
    for (const r of ratings) {
      const movie = await deps.db.query.movies.findFirst({
        where: eq(schema.movies.id, r.subjectId),
      });
      if (!movie) continue;
      lines.push(
        [
          r.createdAt.toISOString().slice(0, 10),
          movie.title,
          movie.releaseDate?.slice(0, 4) ?? "",
          "",
          r.rating,
        ]
          .map(escapeCsvCell)
          .join(","),
      );
    }
    return `${lines.join("\n")}\n`;
  }

  // Diary export (watch occurrences)
  const watches = await deps.db
    .select()
    .from(schema.consumptionOccurrences)
    .where(
      and(
        eq(schema.consumptionOccurrences.userId, deps.userId),
        eq(schema.consumptionOccurrences.workType, "movie"),
        eq(schema.consumptionOccurrences.status, "completed"),
        isNull(schema.consumptionOccurrences.dismissedAt),
      ),
    );
  const lines = [
    "Date,Name,Year,Letterboxd URI,Rating,Rewatch,Tags,Watched Date",
  ];
  for (const w of watches) {
    const movie = await deps.db.query.movies.findFirst({
      where: eq(schema.movies.id, w.workId),
    });
    if (!movie) continue;
    const ratingRow = await deps.db.query.userRatings.findFirst({
      where: and(
        eq(schema.userRatings.userId, deps.userId),
        eq(schema.userRatings.subjectType, "movie"),
        eq(schema.userRatings.subjectId, movie.id),
      ),
    });
    const d = (w.completedAt ?? w.startedAt ?? w.createdAt)
      .toISOString()
      .slice(0, 10);
    lines.push(
      [
        d,
        movie.title,
        movie.releaseDate?.slice(0, 4) ?? "",
        "",
        ratingRow?.rating ?? "",
        w.isRepeat ? "Yes" : "",
        "",
        d,
      ]
        .map(escapeCsvCell)
        .join(","),
    );
  }
  return `${lines.join("\n")}\n`;
}
