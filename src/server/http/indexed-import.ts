import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { AppContext } from "../context.js";
import { requireAuth } from "./auth-hooks.js";
import { PERMISSIONS as P } from "../../shared/permissions.js";
import {
  libraryFormatModule,
  MEDIA_FORMATS,
  eligibleFormat,
} from "../../shared/media-formats.js";
import { NotFoundError } from "../../shared/errors.js";
import { BOOK_IMPORT_FILE_LIMIT } from "../../shared/books.js";
import { AUDIOBOOK_IMPORT_FILE_LIMIT } from "../../shared/audiobooks.js";
import { MUSIC_IMPORT_FILE_LIMIT } from "../../shared/music.js";
import { MOVIE_IMPORT_FILE_LIMIT } from "../../shared/movies.js";
import { TV_IMPORT_FILE_LIMIT } from "../../shared/tv.js";

const books = ["books", P.BOOKS_WRITE, BOOK_IMPORT_FILE_LIMIT] as const;
const routes = {
  books,
  comics: books,
  ttrpg: books,
  audiobooks: ["audiobooks", P.AUDIOBOOKS_WRITE, AUDIOBOOK_IMPORT_FILE_LIMIT],
  podcasts: ["podcasts", P.PODCASTS_WRITE, 10],
  music: ["music/albums", P.MUSIC_WRITE, MUSIC_IMPORT_FILE_LIMIT],
  movies: ["movies", P.MOVIES_WRITE, MOVIE_IMPORT_FILE_LIMIT],
  tv: ["tv", P.TV_WRITE, TV_IMPORT_FILE_LIMIT],
} as const;

export function registerIndexedImport(app: FastifyInstance, ctx: AppContext) {
  app.get("/api/v1/ingest/indexed", async (request) => {
    const user = requireAuth(request);
    for (const permission of [P.INGEST_WRITE, P.INGEST_READ, P.STORAGE_READ])
      ctx.authz.require(user, permission);
    const { rootId, q, after } = z
      .object({
        rootId: z.uuid().optional(),
        q: z.string().trim().max(200).default(""),
        after: z.uuid().optional(),
      })
      .parse(request.query);
    const { rows } = await ctx.db.$client.query<{
      id: string;
      name: string;
      storageId: string;
      libraryId: string;
      library: string;
      contentType: string;
      intendedDomain: string | null;
      recursive: boolean;
    }>(
      `SELECT r.id,r.name,r.storage_location_id "storageId",l.id "libraryId",l.name "library",
 l.content_type "contentType",l.intended_domain "intendedDomain",r.recursive
 FROM ingest_roots r JOIN libraries l ON l.id=r.default_library_id
 JOIN storage_locations s ON s.id=r.storage_location_id
 JOIN storage_locations d ON d.id=l.storage_location_id
 WHERE r.owner_user_id=$1 AND r.enabled AND l.enabled AND s.processing_enabled AND d.processing_enabled
 ORDER BY r.name,r.id`,
      [user.id],
    );
    const roots = rows.flatMap((row) => {
      const module = libraryFormatModule(row);
      if (!module) return [];
      const [route, permission, limit] = routes[module];
      return ctx.authz.can(user, permission)
        ? [{ ...row, module, route, limit }]
        : [];
    });
    if (!rootId) return { data: roots };
    const root = roots.find((r) => r.id === rootId);
    if (!root) throw new NotFoundError("Import source unavailable");
    const extensions = MEDIA_FORMATS.filter((f) =>
      eligibleFormat("file." + f.id, root.module),
    ).map((f) => f.id);
    const files = await ctx.db.$client.query<{ id: string; path: string }>(
      `SELECT f.id,f.relative_path AS path FROM files f
 WHERE f.storage_location_id=$1 AND f.missing_at IS NULL
 AND ($2::uuid IS NULL OR f.id>$2)
 AND strpos(lower(f.relative_path),lower($3))>0
 AND lower(substring(f.relative_path from '[.]([^./]+)$'))=ANY($4::text[])
 AND ($5 OR strpos(f.relative_path,'/')=0)
 AND NOT EXISTS (SELECT FROM ingest_items i WHERE i.source_storage_location_id=f.storage_location_id
 AND i.source_path=f.relative_path AND i.terminal_state IN ('failed','needs_attention','unsupported')
 -- Inventory scans do not retain inode and ctime. Size and mtime alone
 -- cannot prove this is the file that failed. Leave unverified files selectable.
 AND i.source_checksum=f.checksum AND i.source_size=f.size)
 AND NOT EXISTS (SELECT FROM representation_files rf WHERE rf.file_id=f.id)
 AND NOT EXISTS (SELECT FROM ingestion_transfer_intents t LEFT JOIN ingestion_publication_intents p ON p.item_id=t.item_id
 WHERE t.destination_storage_id=f.storage_location_id AND t.destination_path=f.relative_path AND p.state IS DISTINCT FROM 'indexed')
 ORDER BY f.id LIMIT 51`,
      [root.storageId, after ?? null, q, extensions, root.recursive],
    );
    return {
      data: files.rows.slice(0, 50),
      next: files.rows.length > 50 ? files.rows[49]!.id : null,
    };
  });
}
