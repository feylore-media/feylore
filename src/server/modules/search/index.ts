import { NotFoundError, ValidationError } from "../../../shared/errors.js";
import { eq, and, sql, inArray, or, ilike } from "drizzle-orm";
import type { Database } from "../../db/client.js";
import * as schema from "../../db/schema.js";
import { generateId } from "../../security/crypto.js";
import type { SearchIndex, SearchQuery, SearchResult } from "./types.js";

import { tagPrefix, tagLabels } from "../../../shared/tag-query.js";

const doc = schema.searchDocuments;

// Tags belong to the user and the stable subject, not to a rebuildable search row.
function canTag(userId: string) {
  return sql<boolean>`(
    EXISTS (SELECT 1 FROM library_memberships lm WHERE lm.user_id=${userId}
      AND lm.target_type=CASE ${doc.entityType} WHEN 'track' THEN 'album' WHEN 'tv_episode' THEN 'show' ELSE ${doc.entityType} END
      AND lm.target_id=CASE ${doc.entityType}
        WHEN 'track' THEN (SELECT album_id::text FROM music_tracks WHERE id::text=${doc.entityId})
        WHEN 'tv_episode' THEN (SELECT show_id::text FROM tv_episodes WHERE id::text=${doc.entityId})
        ELSE ${doc.entityId} END
      AND ${doc.entityType} IN ('book','audiobook','album','track','movie','show','tv_episode','comic'))
    OR (${doc.entityType}='book' AND EXISTS (SELECT 1 FROM physical_holdings ph
      WHERE ph.user_id=${userId} AND ph.work_type='book' AND ph.work_id=${doc.entityId}))
    OR (${doc.entityType} IN ('podcast','podcast_episode') AND EXISTS (
      SELECT 1 FROM podcast_shows ps
      WHERE ps.id=CASE WHEN ${doc.entityType}='podcast' THEN ${doc.entityId}
        ELSE (SELECT show_id FROM podcast_episodes WHERE id::text=${doc.entityId}) END
      AND (ps.local_owner_id=${userId} OR (ps.local_owner_id IS NULL AND EXISTS (
        SELECT 1 FROM podcast_subscriptions sub WHERE sub.show_id=ps.id AND sub.user_id=${userId}
      )))
    ))
    OR (${doc.entityType}='comic' AND EXISTS (
      SELECT 1 FROM library_memberships lm WHERE lm.user_id=${userId}
        AND lm.target_type='comic' AND lm.target_id=${doc.entityId}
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
        catalogTags: sql<string[]>`CASE
          WHEN ${doc.entityType}='book' THEN ARRAY(SELECT name FROM book_tags WHERE book_id=${doc.entityId} ORDER BY name)
          WHEN ${doc.entityType}='comic' THEN ARRAY(SELECT name FROM comic_metadata_tags WHERE comic_id=${doc.entityId} ORDER BY name)
          ELSE ARRAY[]::text[] END`,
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
        UNION ALL SELECT 'comic',comic_id,name FROM comic_metadata_tags
      )
      SELECT min(label) AS name,count(DISTINCT (kind,subject))::int AS count
      FROM labels JOIN search_documents ON entity_type=kind AND entity_id=subject
      WHERE strpos(lower(label),lower(${q}))>0 AND ${canTag(userId)}
      GROUP BY lower(label) ORDER BY (strpos(lower(label),lower(${q}))=1) DESC, count DESC, lower(label) LIMIT 60`);
    return result.rows;
  }

  async setPersonalTags(
    userId: string,
    type: string,
    id: string,
    tags: string[],
  ) {
    return this.db.transaction(async (tx) => {
      // Also serialize inserts for subjects which have no tag row yet.
      await tx.execute(
        sql`SELECT pg_advisory_xact_lock(hashtextextended(${"personal-tags:" + userId},0))`,
      );
      const [visible] = await tx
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
        await tx
          .insert(table)
          .values({ userId, subjectType: type, subjectId: id, tags: unique })
          .onConflictDoUpdate({
            target: [table.userId, table.subjectType, table.subjectId],
            set: { tags: unique },
          });
      } else {
        await tx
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
    });
  }

  async changePersonalTags(
    userId: string,
    change:
      | { action: "rename" | "delete"; name: string; replacement?: string }
      | {
          action: "add" | "remove";
          name: string;
          items: { type: string; id: string }[];
        },
  ) {
    const table = schema.personalTags;
    return this.db.transaction(async (tx) => {
      // Also serialize inserts for subjects which have no tag row yet.
      await tx.execute(
        sql`SELECT pg_advisory_xact_lock(hashtextextended(${"personal-tags:" + userId},0))`,
      );
      if (!("items" in change)) {
        // A library-wide edit should take one round trip even for thousands of matches.
        const replacement =
          change.action === "rename" ? change.replacement : null;
        const result = await tx.execute(sql`
          WITH candidates AS (
            SELECT pt.subject_type,pt.subject_id,pt.tags,
              ARRAY(
                SELECT (array_agg(label ORDER BY pos DESC))[1]
                FROM (
                  SELECT CASE WHEN lower(original)=lower(${change.name}) THEN ${replacement}::text ELSE original END AS label,pos
                  FROM unnest(pt.tags) WITH ORDINALITY AS t(original,pos)
                ) AS renamed
                WHERE label IS NOT NULL
                GROUP BY lower(label) ORDER BY min(pos)
              ) AS updated
            FROM personal_tags pt
            WHERE pt.user_id=${userId}
              AND EXISTS (SELECT 1 FROM unnest(pt.tags) label WHERE lower(label)=lower(${change.name}))
              AND EXISTS (SELECT 1 FROM search_documents WHERE entity_type=pt.subject_type AND entity_id=pt.subject_id AND ${canTag(userId)})
          ), removed AS (
            DELETE FROM personal_tags pt USING candidates c
            WHERE pt.user_id=${userId} AND (pt.subject_type,pt.subject_id)=(c.subject_type,c.subject_id)
              AND cardinality(c.updated)=0 RETURNING 1
          ), edited AS (
            UPDATE personal_tags pt SET tags=c.updated FROM candidates c
            WHERE pt.user_id=${userId} AND (pt.subject_type,pt.subject_id)=(c.subject_type,c.subject_id)
              AND cardinality(c.updated)>0 AND c.updated<>c.tags RETURNING 1
          )
          SELECT ((SELECT count(*) FROM removed)+(SELECT count(*) FROM edited))::int AS changed`);
        return { changed: Number(result.rows[0]?.changed) };
      }
      const selected = new Map(
        change.items.map((item) => [
          JSON.stringify([item.type, item.id]),
          item,
        ]),
      );
      {
        const visible = await tx
          .select({ id: doc.entityId })
          .from(doc)
          .where(
            and(
              canTag(userId),
              or(
                ...Array.from(selected.values(), (item) =>
                  and(eq(doc.entityType, item.type), eq(doc.entityId, item.id)),
                ),
              ),
            ),
          )
          .for("share");
        if (visible.length !== selected.size)
          throw new NotFoundError("Library item not found");
      }
      const rows = await tx
        .select()
        .from(table)
        .where(
          and(
            eq(table.userId, userId),
            or(
              ...Array.from(selected.values(), (item) =>
                and(
                  eq(table.subjectType, item.type),
                  eq(table.subjectId, item.id),
                ),
              ),
            ),
          ),
        )
        .orderBy(table.subjectType, table.subjectId)
        .for("update");
      const existing = new Map(
        rows.map((row) => [
          JSON.stringify([row.subjectType, row.subjectId]),
          row.tags,
        ]),
      );
      const targets = selected;
      let changed = 0;
      for (const [key, item] of targets) {
        const current = existing.get(key) ?? [];
        const tags = new Map<string, string>();
        for (const old of current) {
          const matches = old.toLowerCase() === change.name.toLowerCase();
          const name = matches && change.action === "remove" ? null : old;
          if (name) tags.set(name.toLowerCase(), name);
        }
        if (change.action === "add" && !tags.has(change.name.toLowerCase()))
          tags.set(change.name.toLowerCase(), change.name);
        if (tags.size > 32) throw new ValidationError("Tag limit exceeded");
        const next = [...tags.values()];
        if (JSON.stringify(next) === JSON.stringify(current)) continue;
        const where = and(
          eq(table.userId, userId),
          eq(table.subjectType, item.type),
          eq(table.subjectId, item.id),
        );
        if (!next.length) await tx.delete(table).where(where);
        else if (current.length)
          await tx.update(table).set({ tags: next }).where(where);
        else
          await tx.insert(table).values({
            userId,
            subjectType: item.type,
            subjectId: item.id,
            tags: next,
          });
        changed++;
      }
      return { changed };
    });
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
    const personMatch = /^person:\s*(?:"([^"]+)"|(.+))$/i.exec(term);
    const personOnly = Boolean(personMatch);
    const personNeedle = (personMatch?.[1] ?? personMatch?.[2] ?? "").trim();
    if (personOnly && !personNeedle) return { results: [] };

    const tagsOnly = !personOnly && tagPrefix.test(term);
    const needle = personOnly
      ? personNeedle
      : term.replace(tagPrefix, "").trim();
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
       OR (${doc.entityType}='comic' AND ${doc.entityId} IN (SELECT comic_id FROM comic_metadata_tags WHERE strpos(lower(name),lower(${label}))>0))
      ))`;
    const labels = tagsOnly ? tagLabels(term) : [needle];
    if (!labels.length || labels.length > 8) return { results: [] };
    const tagged = sql`(${access} AND ${sql.join(labels.map(matchTag), sql` AND `)})`;
    const vector = sql`to_tsvector('english', coalesce(${doc.title}, '') || ' ' || coalesce(${doc.body}, ''))`;
    const textQuery = sql`plainto_tsquery('english', ${needle})`;
    const personVisible = query.userId
      ? sql`(
          EXISTS (SELECT 1 FROM user_favorites uf WHERE uf.user_id=${query.userId}::uuid AND uf.subject_type='person' AND uf.subject_id=${schema.searchDocuments.entityId})
          OR EXISTS (SELECT 1 FROM user_release_tracks urt WHERE urt.user_id=${query.userId}::uuid AND urt.subject_type='person' AND urt.subject_id=${schema.searchDocuments.entityId})
          OR EXISTS (SELECT 1 FROM person_credits pc WHERE pc.people_id=${schema.searchDocuments.entityId} AND (
            (pc.target_type='book' AND (EXISTS (SELECT 1 FROM library_memberships lm WHERE lm.user_id=${query.userId}::uuid AND lm.target_type='book' AND lm.target_id=pc.target_id) OR EXISTS (SELECT 1 FROM physical_holdings ph WHERE ph.user_id=${query.userId}::uuid AND ph.work_type='book' AND ph.work_id=pc.target_id)))
            OR (pc.target_type='comic' AND (EXISTS (SELECT 1 FROM library_memberships lm WHERE lm.user_id=${query.userId}::uuid AND lm.target_type='comic' AND lm.target_id=pc.target_id) OR EXISTS (SELECT 1 FROM physical_holdings ph WHERE ph.user_id=${query.userId}::uuid AND ph.work_type='comic' AND ph.work_id=pc.target_id)))
            OR (pc.target_type IN ('audiobook','movie','album') AND EXISTS (SELECT 1 FROM library_memberships lm WHERE lm.user_id=${query.userId}::uuid AND lm.target_type=pc.target_type AND lm.target_id=pc.target_id))
            OR (pc.target_type='tvShow' AND EXISTS (SELECT 1 FROM library_memberships lm WHERE lm.user_id=${query.userId}::uuid AND lm.target_type='show' AND lm.target_id=pc.target_id))
            OR (pc.target_type='podcast' AND EXISTS (SELECT 1 FROM podcast_shows ps WHERE ps.id=pc.target_id AND (ps.local_owner_id IS NULL OR ps.local_owner_id=${query.userId}::uuid)))
          ))
        )`
      : sql`false`;

    const mediaVisible = query.userId
      ? sql`(
          EXISTS (SELECT 1 FROM library_memberships lm WHERE lm.user_id=${query.userId}::uuid
            AND lm.target_type=CASE ${doc.entityType} WHEN 'track' THEN 'album' WHEN 'tv_episode' THEN 'show' ELSE ${doc.entityType} END
            AND lm.target_id=CASE ${doc.entityType}
              WHEN 'track' THEN (SELECT album_id::text FROM music_tracks WHERE id::text=${doc.entityId})
              WHEN 'tv_episode' THEN (SELECT show_id::text FROM tv_episodes WHERE id::text=${doc.entityId})
              ELSE ${doc.entityId} END
            AND ${doc.entityType} IN ('book','audiobook','album','track','movie','show','tv_episode','comic'))
          OR (${doc.entityType} IN ('book','comic') AND EXISTS (SELECT 1 FROM physical_holdings ph
            WHERE ph.user_id=${query.userId}::uuid AND ph.work_type=${doc.entityType} AND ph.work_id=${doc.entityId}))
          OR (${doc.entityType}='artist' AND EXISTS (SELECT 1 FROM album_artists aa
            INNER JOIN library_memberships lm ON lm.user_id=${query.userId}::uuid AND lm.target_type='album' AND lm.target_id=aa.album_id::text
            WHERE aa.artist_id::text=${doc.entityId}))
        )`
      : sql`false`;

    const conditions = [
      sql`NOT EXISTS(SELECT 1 FROM podcast_shows ps WHERE ps.local_owner_id IS NOT NULL AND ps.local_owner_id IS DISTINCT FROM ${query.userId ?? null}::uuid AND ((${schema.searchDocuments.entityType}='podcast' AND ps.id=${schema.searchDocuments.entityId}) OR (${schema.searchDocuments.entityType}='podcast_episode' AND EXISTS(SELECT 1 FROM podcast_episodes pe WHERE pe.show_id=ps.id AND pe.id::text=${schema.searchDocuments.entityId}))))`,
      sql`(${schema.searchDocuments.entityType} NOT IN ('book','audiobook','album','track','artist','movie','show','tv_episode','comic') OR ${mediaVisible})`,
      sql`(${schema.searchDocuments.entityType}<>'person' OR ${personVisible})`,
      personOnly
        ? sql`(${schema.searchDocuments.entityType}='person' AND (strpos(lower(${doc.title}),lower(${needle}))>0 OR strpos(lower(${doc.body}),lower(${needle}))>0))`
        : tagsOnly
          ? tagged
          : sql`(${vector} @@ ${textQuery} OR strpos(lower(${doc.title}),lower(${needle}))>0 OR ${tagged})`,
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
