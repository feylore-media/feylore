import { NotFoundError } from "../../../shared/errors.js";
import { eq, and, sql, inArray, or, ilike } from "drizzle-orm";
import type { Database } from "../../db/client.js";
import * as schema from "../../db/schema.js";
import { generateId } from "../../security/crypto.js";
import type { SearchIndex, SearchQuery, SearchResult } from "./types.js";

const doc = schema.searchDocuments;
const tagPrefix = /^(#|tag:)/i;

// Tags belong to the user and the stable subject, not to a rebuildable search row.
function canTag(userId: string) {
  return sql<boolean>`(
    EXISTS (SELECT 1 FROM library_memberships lm WHERE lm.user_id=${userId}
      AND lm.target_type=CASE ${doc.entityType} WHEN 'track' THEN 'album' WHEN 'tv_episode' THEN 'show' ELSE ${doc.entityType} END
      AND lm.target_id=CASE ${doc.entityType}
        WHEN 'track' THEN (SELECT album_id::text FROM music_tracks WHERE id::text=${doc.entityId})
        WHEN 'tv_episode' THEN (SELECT show_id::text FROM tv_episodes WHERE id::text=${doc.entityId})
        ELSE ${doc.entityId} END
      AND ${doc.entityType} IN ('book','audiobook','album','track','movie','show','tv_episode'))
    OR (${doc.entityType} IN ('podcast','podcast_episode') AND EXISTS (
      SELECT 1 FROM podcast_shows ps
      WHERE ps.id=CASE WHEN ${doc.entityType}='podcast' THEN ${doc.entityId}
        ELSE (SELECT show_id FROM podcast_episodes WHERE id::text=${doc.entityId}) END
      AND (ps.local_owner_id=${userId} OR (ps.local_owner_id IS NULL AND EXISTS (
        SELECT 1 FROM podcast_subscriptions sub WHERE sub.show_id=ps.id AND sub.user_id=${userId}
      )))
    ))
  )`;
}

export class PostgresSearchIndex implements SearchIndex {
  constructor(private readonly db: Database) {}

  private requireDb(): Database {
    return this.db;
  }

  async upsert(doc: {
    entityType: string;
    entityId: string;
    title: string;
    body?: string;
  }): Promise<void> {
    const db = this.requireDb();
    const existing = await db.query.searchDocuments.findFirst({
      where: and(
        eq(schema.searchDocuments.entityType, doc.entityType),
        eq(schema.searchDocuments.entityId, doc.entityId),
      ),
    });
    const body = doc.body ?? "";

    if (existing) {
      await db
        .update(schema.searchDocuments)
        .set({ title: doc.title, body, indexedAt: new Date() })
        .where(eq(schema.searchDocuments.id, existing.id));
    } else {
      await db.insert(schema.searchDocuments).values({
        id: generateId(),
        entityType: doc.entityType,
        entityId: doc.entityId,
        title: doc.title,
        body,
      });
    }
  }

  async remove(entityType: string, entityId: string): Promise<void> {
    const db = this.requireDb();
    await db
      .delete(schema.searchDocuments)
      .where(
        and(
          eq(schema.searchDocuments.entityType, entityType),
          eq(schema.searchDocuments.entityId, entityId),
        ),
      );
  }

  async itemTags(userId: string, type: string, id: string) {
    const [row] = await this.db
      .select({
        personalTags: sql<
          string[]
        >`ARRAY(SELECT unnest(pt.tags) FROM personal_tags pt WHERE pt.user_id=${userId} AND pt.subject_type=${doc.entityType} AND pt.subject_id=${doc.entityId})`,
        catalogTags: sql<
          string[]
        >`ARRAY(SELECT name FROM book_tags WHERE ${doc.entityType}='book' AND book_id=${doc.entityId} ORDER BY name)`,
      })
      .from(doc)
      .where(
        and(eq(doc.entityType, type), eq(doc.entityId, id), canTag(userId)),
      );
    return row ?? null;
  }

  async listTags(userId: string, q: string) {
    const result = await this.db.execute(sql`
      WITH labels AS (
        SELECT subject_type kind,subject_id subject,unnest(tags) label FROM personal_tags WHERE user_id=${userId}
        UNION ALL SELECT 'book',book_id,name FROM book_tags
      )
      SELECT min(label) AS name,count(DISTINCT (kind,subject))::int AS count
      FROM labels JOIN search_documents ON entity_type=kind AND entity_id=subject
      WHERE strpos(lower(label),lower(${q}))>0 AND ${canTag(userId)}
      GROUP BY lower(label) ORDER BY count DESC, lower(label) LIMIT 60`);
    return result.rows;
  }

  async setPersonalTags(
    userId: string,
    type: string,
    id: string,
    tags: string[],
  ) {
    const [visible] = await this.db
      .select({ id: doc.id })
      .from(doc)
      .where(
        and(eq(doc.entityType, type), eq(doc.entityId, id), canTag(userId)),
      );
    if (!visible) throw new NotFoundError("Library item not found");
    const table = schema.personalTags;
    const unique = [
      ...new Map(tags.map((tag) => [tag.toLowerCase(), tag])).values(),
    ];
    if (unique.length) {
      await this.db
        .insert(table)
        .values({ userId, subjectType: type, subjectId: id, tags: unique })
        .onConflictDoUpdate({
          target: [table.userId, table.subjectType, table.subjectId],
          set: { tags: unique },
        });
    } else {
      await this.db
        .delete(table)
        .where(
          and(
            eq(table.userId, userId),
            eq(table.subjectType, type),
            eq(table.subjectId, id),
          ),
        );
    }
    return unique;
  }

  async query(
    query: SearchQuery,
  ): Promise<{ results: SearchResult[]; nextCursor?: string }> {
    const db = this.requireDb();
    const limit = query.limit ?? 50;
    const offset = query.cursor ? parseInt(query.cursor, 10) : 0;

    if (!query.q.trim()) {
      return { results: [] };
    }

    const term = query.q.trim().normalize();
    const tagsOnly = tagPrefix.test(term);
    const needle = term.replace(tagPrefix, "").trim();
    if (!needle) return { results: [] };
    const access = query.userId ? canTag(query.userId) : sql<boolean>`false`;
    const personal = sql<
      string[]
    >`ARRAY(SELECT unnest(pt.tags) FROM personal_tags pt
      WHERE pt.user_id=${query.userId ?? null} AND pt.subject_type=${doc.entityType} AND pt.subject_id=${doc.entityId})`;
    const catalog = sql<string[]>`ARRAY(SELECT bt.name FROM book_tags bt
      WHERE ${doc.entityType}='book' AND bt.book_id=${doc.entityId} ORDER BY bt.name)`;
    const matchTag = (label: string) => sql`((
       (${doc.entityType},${doc.entityId}) IN (SELECT pt.subject_type,pt.subject_id FROM personal_tags pt
        WHERE pt.user_id=${query.userId ?? null} AND EXISTS (SELECT 1 FROM unnest(pt.tags) tag WHERE strpos(lower(tag),lower(${label}))>0))
       OR (${doc.entityType}='book' AND ${doc.entityId} IN (SELECT book_id FROM book_tags WHERE strpos(lower(name),lower(${label}))>0))
      ))`;
    const labels = tagsOnly
      ? needle
          .split(",")
          .map((label) => label.trim().replace(/^#/, "").trim())
          .filter(Boolean)
      : [needle];
    if (!labels.length || labels.length > 8) return { results: [] };
    const tagged = sql`(${access} AND ${sql.join(labels.map(matchTag), sql` AND `)})`;
    const vector = sql`to_tsvector('english', coalesce(${doc.title}, '') || ' ' || coalesce(${doc.body}, ''))`;
    const textQuery = sql`plainto_tsquery('english', ${term})`;
    const conditions = [
      sql`NOT EXISTS(SELECT 1 FROM podcast_shows ps WHERE ps.local_owner_id IS NOT NULL AND ps.local_owner_id IS DISTINCT FROM ${query.userId ?? null}::uuid AND ((${schema.searchDocuments.entityType}='podcast' AND ps.id=${schema.searchDocuments.entityId}) OR (${schema.searchDocuments.entityType}='podcast_episode' AND EXISTS(SELECT 1 FROM podcast_episodes pe WHERE pe.show_id=ps.id AND pe.id::text=${schema.searchDocuments.entityId}))))`,
      tagsOnly ? tagged : sql`(${vector} @@ ${textQuery} OR ${tagged})`,
    ];

    if (query.types && query.types.length > 0) {
      conditions.push(inArray(schema.searchDocuments.entityType, query.types));
    }

    const rows = await db
      .select({
        entityType: schema.searchDocuments.entityType,
        entityId: schema.searchDocuments.entityId,
        title: schema.searchDocuments.title,
        body: schema.searchDocuments.body,
        canTag: access,
        personalTags: personal,
        catalogTags: catalog,
      })
      .from(schema.searchDocuments)
      .where(and(...conditions))
      .orderBy(
        ...(tagsOnly ? [] : [sql`ts_rank(${vector}, ${textQuery}) DESC`]),
        doc.title,
        doc.entityType,
        doc.entityId,
      )
      .limit(limit + 1)
      .offset(offset);

    const hasMore = rows.length > limit;
    const page = hasMore ? rows.slice(0, limit) : rows;

    return {
      results: page.map((r) => ({
        type: r.entityType,
        id: r.entityId,
        title: r.title,
        ...(r.canTag
          ? { personalTags: r.personalTags, catalogTags: r.catalogTags }
          : {}),
        snippet: r.body?.slice(0, 120) ?? undefined,
      })),
      nextCursor: hasMore ? String(offset + limit) : undefined,
    };
  }

  async searchBooksByTitle(
    db: Database,
    bookIds: string[],
    q: string,
  ): Promise<string[]> {
    if (bookIds.length === 0) return [];
    if (tagPrefix.test(q.trim())) return [];
    const pattern = `%${q}%`;
    const rows = await db
      .select({ id: schema.books.id })
      .from(schema.books)
      .where(
        and(
          inArray(schema.books.id, bookIds),
          or(
            ilike(schema.books.title, pattern),
            ilike(schema.books.subtitle, pattern),
          ),
        ),
      );
    return rows.map((r) => r.id);
  }

  async searchAudiobooksByTitle(
    db: Database,
    audiobookIds: string[],
    q: string,
  ): Promise<string[]> {
    if (audiobookIds.length === 0) return [];
    if (tagPrefix.test(q.trim())) return [];
    const pattern = `%${q}%`;
    const rows = await db
      .select({ id: schema.audiobooks.id })
      .from(schema.audiobooks)
      .where(
        and(
          inArray(schema.audiobooks.id, audiobookIds),
          or(
            ilike(schema.audiobooks.title, pattern),
            ilike(schema.audiobooks.subtitle, pattern),
          ),
        ),
      );
    return rows.map((r) => r.id);
  }

  async searchMoviesByTitle(
    db: Database,
    movieIds: string[],
    q: string,
  ): Promise<string[]> {
    if (movieIds.length === 0) return [];
    if (tagPrefix.test(q.trim())) return [];
    const pattern = `%${q}%`;
    const rows = await db
      .select({ id: schema.movies.id })
      .from(schema.movies)
      .where(
        and(
          inArray(schema.movies.id, movieIds),
          or(
            ilike(schema.movies.title, pattern),
            ilike(schema.movies.subtitle, pattern),
          ),
        ),
      );
    return rows.map((r) => r.id);
  }

  async searchAlbumsByTitle(
    db: Database,
    albumIds: string[],
    q: string,
  ): Promise<string[]> {
    if (albumIds.length === 0) return [];
    if (tagPrefix.test(q.trim())) return [];
    const pattern = `%${q}%`;
    const rows = await db
      .select({ id: schema.albums.id })
      .from(schema.albums)
      .where(
        and(
          inArray(schema.albums.id, albumIds),
          or(
            ilike(schema.albums.title, pattern),
            ilike(schema.albums.subtitle, pattern),
          ),
        ),
      );
    return rows.map((r) => r.id);
  }

  async searchTracksByTitle(
    db: Database,
    trackIds: string[],
    q: string,
  ): Promise<string[]> {
    if (trackIds.length === 0) return [];
    if (tagPrefix.test(q.trim())) return [];
    const pattern = `%${q}%`;
    const rows = await db
      .select({ id: schema.musicTracks.id })
      .from(schema.musicTracks)
      .where(
        and(
          inArray(schema.musicTracks.id, trackIds),
          ilike(schema.musicTracks.title, pattern),
        ),
      );
    return rows.map((r) => r.id);
  }

  async searchArtistsByTitle(
    db: Database,
    artistIds: string[],
    q: string,
  ): Promise<string[]> {
    if (artistIds.length === 0) return [];
    if (tagPrefix.test(q.trim())) return [];
    const pattern = `%${q}%`;
    const rows = await db
      .select({ id: schema.musicArtists.id })
      .from(schema.musicArtists)
      .where(
        and(
          inArray(schema.musicArtists.id, artistIds),
          or(
            ilike(schema.musicArtists.name, pattern),
            ilike(schema.musicArtists.sortName, pattern),
          ),
        ),
      );
    return rows.map((r) => r.id);
  }
}
