import type {
  RelativeDateValue,
  ShelfExpression,
  ShelfRuleOperator,
} from "../../../shared/shelf-expression.js";
import {
  getShelfRuleField,
  isRelativeDateValue,
  validateShelfExpressionForScope,
} from "../../../shared/shelf-rule-fields.js";
import type { ShelfScopeId } from "../../../shared/shelf-scopes.js";
import { ValidationError } from "../../../shared/errors.js";
import { DEFAULT_ENABLED_MODULES } from "../../../shared/media-modules.js";
import { subjectTypesForShelfScope } from "../../../shared/shelf-scopes.js";

export type SqlParameter = (value: unknown, cast?: string) => string;

const VALUE_COLUMNS: Record<string, string> = {
  title: "candidate.title",
  creator: "candidate.creator",
  personId: "candidate.person_ids",
  genre: "candidate.genre",
  tag: "candidate.tags",
  favorite: "candidate.favorite",
  rating: "candidate.rating",
  addedAt: "candidate.added_at",
  releaseDate: "candidate.release_date",
  status: "candidate.status",
  collection: "candidate.collection",
  bookSeriesId: "candidate.book_series_ids",
  comicSeriesId: "candidate.comic_series_ids",
  audiobookSeriesId: "candidate.audiobook_series_ids",
  movieCollectionId: "candidate.movie_collection_ids",
  tvShowId: "candidate.tv_show_ids",
  podcastShowId: "candidate.podcast_show_ids",
  musicArtistId: "candidate.music_artist_ids",
  format: "candidate.formats",
  language: "candidate.language",
  durationSeconds: "candidate.duration_seconds",
};
const PHYSICAL_COPY_FIELDS = new Set([
  "physicalFormat",
  "physicalLocation",
  "onLoan",
  "signed",
]);

export function validateLibraryFilter(
  expression: ShelfExpression,
  scope: ShelfScopeId,
) {
  const errors = validateShelfExpressionForScope(expression, scope);
  if (errors.length) throw new ValidationError(errors.join("; "));
}

export function compileLibraryFilter(
  expression: ShelfExpression,
  scope: ShelfScopeId,
  parameter: SqlParameter,
): string {
  validateLibraryFilter(expression, scope);
  const applicable = parameter(subjectTypesForShelfScope(scope), "text[]");
  return `(candidate.subject_type = ANY(${applicable}) AND ${compileNode(expression, parameter)})`;
}

function compileNode(node: ShelfExpression, parameter: SqlParameter): string {
  if (node.type === "group") {
    if (node.operator === "and") {
      const physicalRules = node.children.filter(
        (child): child is Extract<ShelfExpression, { type: "rule" }> =>
          child.type === "rule" && PHYSICAL_COPY_FIELDS.has(child.field),
      );
      if (physicalRules.length > 1) {
        const remaining = node.children.filter(
          (child) =>
            !physicalRules.includes(
              child as Extract<ShelfExpression, { type: "rule" }>,
            ),
        );
        return `(${[
          compilePhysicalCopyGroup(physicalRules, parameter),
          ...remaining.map((child) => compileNode(child, parameter)),
        ].join(" AND ")})`;
      }
    }
    const children = node.children.map((child) =>
      compileNode(child, parameter),
    );
    return `(${children.join(node.operator === "and" ? " AND " : " OR ")})`;
  }

  const field = getShelfRuleField(node.field);
  if (!field) return "FALSE";
  if (node.field === "inLibrary" && node.value !== true) return "FALSE";

  if (PHYSICAL_COPY_FIELDS.has(node.field)) {
    const applicable = parameter(field.applicableSubjectTypes, "text[]");
    return `(candidate.subject_type = ANY(${applicable}) AND ${compilePhysicalCopyGroup([node], parameter)})`;
  }

  const applicable = parameter(field.applicableSubjectTypes, "text[]");
  const value = node.value;
  const contextGuard = `candidate.subject_type = ANY(${applicable})`;

  if (node.field === "inLibrary") {
    return node.value === true ? contextGuard : "FALSE";
  }

  if (
    node.field === "bookSeriesId" ||
    node.field === "comicSeriesId" ||
    node.field === "audiobookSeriesId" ||
    node.field === "movieCollectionId" ||
    node.field === "personId" ||
    node.field === "tvShowId" ||
    node.field === "podcastShowId" ||
    node.field === "musicArtistId"
  ) {
    if (typeof value !== "string") return "FALSE";
    return `(${contextGuard} AND ${VALUE_COLUMNS[node.field]} @> ARRAY[${parameter(value, "text")}]::text[])`;
  }

  if (node.field === "availability") {
    if (typeof value !== "string") return "FALSE";
    const predicate =
      value === "accessible-digital"
        ? "candidate.has_digital"
        : value === "accessible-digital-and-physical"
          ? "(candidate.has_digital OR candidate.physical_owned)"
          : value === "physical-only"
            ? "candidate.physical_owned"
            : "TRUE";
    return `(${contextGuard} AND ${predicate})`;
  }

  if (node.field === "physicalOwned") {
    if (typeof value !== "boolean") return "FALSE";
    return `(${contextGuard} AND candidate.physical_owned = ${parameter(value, "boolean")})`;
  }

  const column = VALUE_COLUMNS[node.field];
  if (!column) return "FALSE";

  if (node.field === "addedAt") {
    const threshold = compileDateValue(value, parameter);
    return `(${contextGuard} AND ${compileOperator(column, node.operator, threshold)})`;
  }

  if (node.field === "releaseDate") {
    const threshold = compileDateValue(value, parameter);
    const parsedDate = `CASE WHEN ${column} ~ '^\\d{4}-\\d{2}-\\d{2}' THEN substring(${column} from 1 for 10)::timestamptz WHEN ${column} ~ '^\\d{4}$' THEN (${column} || '-01-01')::timestamptz ELSE NULL END`;
    return `(${contextGuard} AND ${parsedDate} IS NOT NULL AND ${compileOperator(parsedDate, node.operator, threshold)})`;
  }

  if (
    node.field === "genre" ||
    node.field === "tag" ||
    node.field === "format"
  ) {
    if (node.operator === "in" && Array.isArray(value)) {
      const expected = parameter(value.map(String), "text[]");
      return `(${contextGuard} AND EXISTS (
        SELECT 1 FROM unnest(${column}) AS item_value
        WHERE lower(item_value) = ANY(SELECT lower(v) FROM unnest(${expected}) AS v)
      ))`;
    }
    if (typeof value !== "string") return "FALSE";
    if (node.operator === "eq") {
      const expected = parameter(value.toLowerCase(), "text");
      return `(${contextGuard} AND EXISTS (
        SELECT 1 FROM unnest(${column}) AS item_value
        WHERE lower(item_value) = ${expected}
      ))`;
    }
    const needle = parameter(value.toLowerCase());
    return `(${contextGuard} AND EXISTS (
      SELECT 1 FROM unnest(${column}) AS item_value
      WHERE position(${needle} in lower(item_value)) > 0
    ))`;
  }

  if (node.field === "favorite") {
    if (typeof value !== "boolean") return "FALSE";
    const expected = parameter(value, "boolean");
    return `(${contextGuard} AND ${column} = ${expected})`;
  }

  if (node.field === "rating" || node.field === "durationSeconds") {
    if (typeof value !== "number" || !Number.isFinite(value)) return "FALSE";
    const expected = parameter(
      value,
      node.field === "durationSeconds" ? "int" : "double precision",
    );
    return `(${contextGuard} AND ${column} IS NOT NULL AND ${compileOperator(column, node.operator, expected)})`;
  }

  if (node.field === "status") {
    if (typeof value !== "string") return "FALSE";
    const expected = parameter(value, "text");
    return `(${contextGuard} AND ${compileOperator(column, node.operator, expected)})`;
  }

  if (typeof value !== "string") return "FALSE";
  const expected = parameter(
    node.operator === "contains" ? value.toLowerCase() : value,
    "text",
  );
  if (node.operator === "contains") {
    return `(${contextGuard} AND position(${expected} in lower(${column})) > 0)`;
  }
  return `(${contextGuard} AND ${compileOperator(column, node.operator, expected)})`;
}

function compilePhysicalCopyGroup(
  nodes: Extract<ShelfExpression, { type: "rule" }>[],
  parameter: SqlParameter,
): string {
  const clauses = nodes.map((node) => {
    if (node.field === "onLoan" || node.field === "signed") {
      if (typeof node.value !== "boolean") return "FALSE";
      const property = node.field === "onLoan" ? "onLoan" : "signed";
      return `(physical_copy.value->>'${property}')::boolean = ${parameter(node.value, "boolean")}`;
    }
    if (typeof node.value !== "string") return "FALSE";
    const property = node.field === "physicalFormat" ? "format" : "location";
    const value = parameter(node.value.toLowerCase(), "text");
    return node.operator === "contains"
      ? `position(${value} in lower(coalesce(physical_copy.value->>'${property}', ''))) > 0`
      : `lower(coalesce(physical_copy.value->>'${property}', '')) = ${value}`;
  });
  return `EXISTS (
    SELECT 1 FROM jsonb_array_elements(candidate.physical_copies) AS physical_copy(value)
    WHERE ${clauses.join(" AND ")}
  )`;
}

function compileDateValue(value: unknown, parameter: SqlParameter): string {
  if (isRelativeDateValue(value)) {
    const relative = value as RelativeDateValue;
    const amount = parameter(relative.amount, "int");
    const unit = relative.unit;
    return `(now() - (${amount} * interval '1 ${unit}'))`;
  }
  if (typeof value !== "string" || Number.isNaN(Date.parse(value))) {
    return "NULL::timestamptz";
  }
  return parameter(value, "timestamptz");
}

function compileOperator(
  column: string,
  operator: ShelfRuleOperator,
  value: string,
): string {
  switch (operator) {
    case "eq":
      return `${column} = ${value}`;
    case "neq":
      return `${column} IS DISTINCT FROM ${value}`;
    case "gt":
      return `${column} > ${value}`;
    case "gte":
      return `${column} >= ${value}`;
    case "lt":
      return `${column} < ${value}`;
    case "lte":
      return `${column} <= ${value}`;
    case "contains":
      return `position(lower(${value}) in lower(${column})) > 0`;
    case "in":
      return `${column} = ANY(${value})`;
  }
}

export function buildCandidateValuesCtes(
  userParam = "$1",
  requiredFields?: ReadonlySet<string>,
  target?: { subjectTypeParam: string; subjectIdParam: string },
  options?: {
    allowedSubjectTypes?: ReadonlySet<string>;
    restrictToManualShelfIdsParam?: string;
  },
): string {
  const allowed = options?.allowedSubjectTypes;
  const allowType = (type: string) => !allowed || allowed.has(type);
  const manualCteSql = options?.restrictToManualShelfIdsParam
    ? `manual_candidate_keys AS MATERIALIZED (
    SELECT DISTINCT subject_type, subject_id
    FROM shelf_items
    WHERE shelf_id = ANY(${options.restrictToManualShelfIdsParam})
  ), `
    : "";
  const manualFilter = (typeExpression: string, idExpression: string) =>
    options?.restrictToManualShelfIdsParam
      ? ` AND EXISTS (SELECT 1 FROM manual_candidate_keys mk WHERE mk.subject_type = ${typeExpression}::text AND mk.subject_id = ${idExpression}::text)`
      : "";
  const needsBaseMediaJoins = !requiredFields || requiredFields.size > 0;
  const required = (field: string) =>
    !requiredFields || requiredFields.has(field);
  const includeAuthors = required("creator");
  const includePersonIds = required("personId");
  const includeGenres = required("genre");
  const includeTags = required("tag");
  const includeRating = required("rating");
  const includeCollections = required("collection");
  const includeBookSeriesIds = required("bookSeriesId");
  const includeComicSeriesIds = required("comicSeriesId");
  const includeAudiobookSeriesIds = required("audiobookSeriesId");
  const includeMovieCollectionIds = required("movieCollectionId");
  const includeTvShowIds = required("tvShowId");
  const includePodcastShowIds = required("podcastShowId");
  const includeMusicArtistIds = required("musicArtistId");
  const includeBookSeries = includeCollections || includeBookSeriesIds;
  const includeAudiobookSeries =
    includeCollections || includeAudiobookSeriesIds;
  const includeMovieCollections =
    includeCollections || includeMovieCollectionIds;
  const includeAvailability = required("availability");
  const includeFormats = required("format");
  const includeLanguage = required("language");
  const includeDuration = required("durationSeconds");
  const includePhysical =
    [
      "physicalOwned",
      "physicalFormat",
      "physicalLocation",
      "onLoan",
      "signed",
    ].some(required) ||
    includeAvailability ||
    includeFormats;
  const targetFilter = (typeExpression: string, idExpression: string) =>
    target
      ? ` AND ${typeExpression}::text=${target.subjectTypeParam}::text AND ${idExpression}::text=${target.subjectIdParam}::text`
      : "";
  const candidateBranches: string[] = [];
  const directMembershipTypes = [
    "book",
    "comic",
    "audiobook",
    "album",
    "movie",
    "show",
  ].filter(allowType);
  if (directMembershipTypes.length > 0) {
    const typeList = directMembershipTypes.map((t) => `'${t}'`).join(",");
    candidateBranches.push(
      options?.restrictToManualShelfIdsParam
        ? `SELECT lm.target_type::text AS subject_type, lm.target_id::text AS subject_id, lm.added_at, 0 AS source_order
       FROM manual_candidate_keys mk
       JOIN library_memberships lm
         ON lm.user_id = ${userParam} AND lm.target_type = mk.subject_type AND lm.target_id = mk.subject_id
       WHERE mk.subject_type IN (${typeList})${targetFilter("lm.target_type", "lm.target_id")}`
        : `SELECT target_type::text AS subject_type, target_id::text AS subject_id, added_at, 0 AS source_order
       FROM library_memberships WHERE user_id = ${userParam} AND target_type IN (${typeList})${targetFilter("target_type", "target_id")}`,
    );
  }
  const physicalTypes = [
    "book",
    "comic",
    "audiobook",
    "movie",
    "show",
    "album",
  ].filter(allowType);
  if (physicalTypes.length > 0) {
    const typeList = physicalTypes.map((t) => `'${t}'`).join(",");
    candidateBranches.push(
      options?.restrictToManualShelfIdsParam
        ? `SELECT ph.work_type::text, ph.work_id::text, ph.created_at, 1
       FROM manual_candidate_keys mk
       JOIN physical_holdings ph
         ON ph.user_id = ${userParam} AND ph.work_type = mk.subject_type AND ph.work_id = mk.subject_id
       WHERE mk.subject_type IN (${typeList})${targetFilter("ph.work_type", "ph.work_id")}`
        : `SELECT work_type::text, work_id::text, created_at, 1
       FROM physical_holdings WHERE user_id = ${userParam} AND work_type IN (${typeList})${targetFilter("work_type", "work_id")}`,
    );
  }
  if (allowType("track")) {
    candidateBranches.push(
      `SELECT 'track'::text, track.id::text, album_membership.added_at, 0
       FROM music_tracks track
       JOIN library_memberships album_membership
         ON album_membership.target_type='album' AND album_membership.target_id=track.album_id AND album_membership.user_id=${userParam}
       WHERE ${target ? `${target.subjectTypeParam}::text='track' AND track.id::text=${target.subjectIdParam}::text` : "true"}${manualFilter("'track'", "track.id")}`,
    );
  }
  if (allowType("artist")) {
    candidateBranches.push(
      `SELECT 'artist'::text, association.artist_id::text, album_membership.added_at, 0
       FROM album_artists association
       JOIN library_memberships album_membership
         ON album_membership.target_type='album' AND album_membership.target_id=association.album_id AND album_membership.user_id=${userParam}
       WHERE ${target ? `${target.subjectTypeParam}::text='artist' AND association.artist_id::text=${target.subjectIdParam}::text` : "true"}${manualFilter("'artist'", "association.artist_id")}`,
    );
  }
  if (allowType("tv_episode")) {
    candidateBranches.push(
      `SELECT 'tv_episode'::text, episode.id::text, show_membership.added_at, 0
       FROM tv_episodes episode
       JOIN library_memberships show_membership
         ON show_membership.target_type='show' AND show_membership.target_id=episode.show_id AND show_membership.user_id=${userParam}
       WHERE ${target ? `${target.subjectTypeParam}::text='tv_episode' AND episode.id::text=${target.subjectIdParam}::text` : "true"}${manualFilter("'tv_episode'", "episode.id")}`,
    );
  }
  if (allowType("podcast")) {
    candidateBranches.push(
      `SELECT 'podcast'::text, show.id::text, coalesce(subscription.subscribed_at, show.created_at), 0
       FROM podcast_shows show
       LEFT JOIN podcast_subscriptions subscription
         ON subscription.show_id=show.id AND subscription.user_id=${userParam}
       WHERE (show.is_private = false OR show.local_owner_id=${userParam})
         AND (show.local_owner_id IS NULL OR show.local_owner_id=${userParam})${targetFilter("'podcast'", "show.id")}${manualFilter("'podcast'", "show.id")}`,
    );
  }
  if (allowType("podcast_episode")) {
    candidateBranches.push(
      `SELECT 'podcast_episode'::text, episode.id::text, coalesce(subscription.subscribed_at, show.created_at), 0
       FROM podcast_episodes episode
       JOIN podcast_shows show ON show.id=episode.show_id
       LEFT JOIN podcast_subscriptions subscription
         ON subscription.show_id=show.id AND subscription.user_id=${userParam}
       WHERE episode.unavailable_at IS NULL
         AND (show.is_private = false OR show.local_owner_id=${userParam})
         AND (show.local_owner_id IS NULL OR show.local_owner_id=${userParam})${targetFilter("'podcast_episode'", "episode.id")}${manualFilter("'podcast_episode'", "episode.id")}`,
    );
  }
  const candidateRefsSql = candidateBranches.length
    ? candidateBranches.join("\n    UNION ALL\n    ")
    : `SELECT NULL::text AS subject_type, NULL::text AS subject_id, NULL::timestamptz AS added_at, 0 AS source_order WHERE false`;
  return `${manualCteSql}enabled_media_modules AS (
    SELECT coalesce(
      (SELECT value->'enabled' FROM system_settings WHERE key='modules.enabled'),
      '${JSON.stringify(DEFAULT_ENABLED_MODULES)}'::jsonb
    ) AS ids
  ), candidate_refs AS (
    ${candidateRefsSql}
  ), module_filtered_refs AS (
    SELECT reference.* FROM candidate_refs reference
    CROSS JOIN enabled_media_modules enabled
    WHERE CASE reference.subject_type
      WHEN 'book' THEN enabled.ids ? 'books'
      WHEN 'comic' THEN enabled.ids ? 'comics'
      WHEN 'audiobook' THEN enabled.ids ? 'audiobooks'
      WHEN 'album' THEN enabled.ids ? 'music'
      WHEN 'track' THEN enabled.ids ? 'music'
      WHEN 'artist' THEN enabled.ids ? 'music'
      WHEN 'movie' THEN enabled.ids ? 'video'
      WHEN 'show' THEN enabled.ids ? 'video'
      WHEN 'tv_episode' THEN enabled.ids ? 'video'
      WHEN 'podcast' THEN true
      WHEN 'podcast_episode' THEN true
      ELSE true
    END
  ), ranked_candidates AS (
    SELECT subject_type, subject_id, added_at,
      row_number() OVER (PARTITION BY subject_type, subject_id ORDER BY source_order, added_at) AS row_num
    FROM module_filtered_refs
  ), candidates AS (
    SELECT subject_type, subject_id, added_at FROM ranked_candidates WHERE row_num = 1
  ), candidate_values AS (
    SELECT c.subject_type, c.subject_id, c.added_at,
      ${required("title") ? "CASE c.subject_type WHEN 'book' THEN b.title WHEN 'comic' THEN comic.title WHEN 'audiobook' THEN audiobook.title WHEN 'movie' THEN m.title WHEN 'album' THEN album.title WHEN 'track' THEN track.title WHEN 'artist' THEN artist.name WHEN 'show' THEN tv_show.title WHEN 'tv_episode' THEN tv_episode.title WHEN 'podcast' THEN podcast_show.title WHEN 'podcast_episode' THEN podcast_episode.title ELSE NULL END" : "NULL::text"} AS title,
      ${includeAuthors ? "CASE c.subject_type WHEN 'book' THEN ba.names WHEN 'comic' THEN comic_people.names WHEN 'audiobook' THEN ab_authors.names WHEN 'movie' THEN md.names WHEN 'album' THEN aa.names WHEN 'track' THEN aa.names WHEN 'show' THEN tvc.names WHEN 'tv_episode' THEN tvc.names WHEN 'podcast' THEN podcast_show.author WHEN 'podcast_episode' THEN podcast_ep_show.author ELSE NULL END" : "NULL::text"} AS creator,
      ${includeGenres ? "CASE c.subject_type WHEN 'book' THEN bg.names WHEN 'comic' THEN comic_genres.names WHEN 'audiobook' THEN ab_genres.names WHEN 'movie' THEN mg.names WHEN 'album' THEN ag.names WHEN 'track' THEN ag.names WHEN 'show' THEN tvg.names WHEN 'tv_episode' THEN tvg.names WHEN 'podcast' THEN ARRAY(SELECT jsonb_array_elements_text(coalesce(podcast_show.categories_json, '[]'::jsonb))) WHEN 'podcast_episode' THEN ARRAY(SELECT jsonb_array_elements_text(coalesce(podcast_ep_show.categories_json, '[]'::jsonb))) ELSE NULL END" : "NULL::text[]"} AS genre,
      ${required("favorite") ? `EXISTS (SELECT 1 FROM user_favorites f WHERE f.user_id=${userParam} AND f.subject_type=c.subject_type AND f.subject_id=c.subject_id)` : "false"} AS favorite,
      ${
        required("status")
          ? `CASE WHEN c.subject_type='comic' THEN
             CASE
               WHEN EXISTS (SELECT 1 FROM representation_progress reading WHERE reading.user_id=${userParam} AND reading.work_type='comic' AND reading.work_id=c.subject_id AND reading.completed_at IS NOT NULL)
                 OR EXISTS (SELECT 1 FROM work_consumption_records record WHERE record.user_id=${userParam} AND record.work_type='comic' AND record.work_id=c.subject_id AND record.status='completed') THEN 'completed'
               WHEN EXISTS (
                 SELECT 1 FROM comic_collection_entries entry
                 JOIN library_memberships collected_membership ON collected_membership.user_id=${userParam} AND collected_membership.target_type='comic' AND collected_membership.target_id=entry.collection_comic_id
                 WHERE entry.coverage_type='full'
                   AND (entry.collected_comic_id=c.subject_id OR (entry.collected_comic_id IS NULL AND entry.issue_number_text=comic.issue_number_text AND EXISTS (SELECT 1 FROM comic_series source_series WHERE source_series.id=comic.series_id AND lower(trim(source_series.title))=lower(trim(entry.series_title)))))
                   AND (EXISTS (SELECT 1 FROM consumption_occurrences occurrence WHERE occurrence.user_id=${userParam} AND occurrence.work_type='comic' AND occurrence.work_id=entry.collection_comic_id AND occurrence.status='completed' AND occurrence.dismissed_at IS NULL) OR EXISTS (SELECT 1 FROM work_consumption_records record WHERE record.user_id=${userParam} AND record.work_type='comic' AND record.work_id=entry.collection_comic_id AND record.status='completed'))
               ) THEN 'completed'
               WHEN EXISTS (SELECT 1 FROM representation_progress reading WHERE reading.user_id=${userParam} AND reading.work_type='comic' AND reading.work_id=c.subject_id) THEN 'in_progress'
               WHEN EXISTS (SELECT 1 FROM work_consumption_records record WHERE record.user_id=${userParam} AND record.work_type='comic' AND record.work_id=c.subject_id) THEN 'in_progress'
               ELSE 'unread' END
           WHEN c.subject_type='book' THEN
             CASE
               WHEN EXISTS (SELECT 1 FROM representation_progress reading WHERE reading.user_id=${userParam} AND reading.work_type='book' AND reading.work_id=c.subject_id AND reading.completed_at IS NOT NULL)
                 OR EXISTS (SELECT 1 FROM work_consumption_records record WHERE record.user_id=${userParam} AND record.work_type='book' AND record.work_id=c.subject_id AND record.status='completed')
                 OR EXISTS (SELECT 1 FROM consumption_occurrences occurrence WHERE occurrence.user_id=${userParam} AND occurrence.work_type='book' AND occurrence.work_id=c.subject_id AND occurrence.status='completed' AND occurrence.dismissed_at IS NULL) THEN 'completed'
               WHEN EXISTS (SELECT 1 FROM representation_progress reading WHERE reading.user_id=${userParam} AND reading.work_type='book' AND reading.work_id=c.subject_id)
                 OR EXISTS (SELECT 1 FROM work_consumption_records record WHERE record.user_id=${userParam} AND record.work_type='book' AND record.work_id=c.subject_id AND record.status IN ('in_progress', 'paused')) THEN 'in_progress'
               ELSE 'unread' END
           WHEN c.subject_type='audiobook' THEN
             CASE
               WHEN EXISTS (SELECT 1 FROM representation_progress reading WHERE reading.user_id=${userParam} AND reading.work_type='audiobook' AND reading.work_id=c.subject_id AND reading.completed_at IS NOT NULL)
                 OR EXISTS (SELECT 1 FROM work_consumption_records record WHERE record.user_id=${userParam} AND record.work_type='audiobook' AND record.work_id=c.subject_id AND record.status='completed')
                 OR coalesce((p.locator_json->>'completed')::boolean, false) THEN 'completed'
               WHEN EXISTS (SELECT 1 FROM representation_progress reading WHERE reading.user_id=${userParam} AND reading.work_type='audiobook' AND reading.work_id=c.subject_id)
                 OR p.work_id IS NOT NULL THEN 'in_progress'
               ELSE 'unread' END
           WHEN p.work_id IS NULL THEN 'unread'
           WHEN coalesce((p.locator_json->>'completed')::boolean, false) THEN 'completed'
           ELSE 'in_progress' END`
          : "NULL::text"
      } AS status,
      ${includeCollections ? "CASE c.subject_type WHEN 'book' THEN bs.name WHEN 'comic' THEN comic_series.title WHEN 'audiobook' THEN ab_series.name WHEN 'movie' THEN mc.title ELSE NULL END" : "NULL::text"} AS collection,
      ${includeBookSeriesIds ? "coalesce(bs.series_ids, ARRAY[]::text[])" : "ARRAY[]::text[]"} AS book_series_ids,
      ${includeComicSeriesIds ? "CASE WHEN c.subject_type='comic' AND comic.series_id IS NOT NULL THEN ARRAY[comic.series_id::text] ELSE ARRAY[]::text[] END" : "ARRAY[]::text[]"} AS comic_series_ids,
      ${includeAudiobookSeriesIds ? "coalesce(ab_series.series_ids, ARRAY[]::text[])" : "ARRAY[]::text[]"} AS audiobook_series_ids,
      ${includeMovieCollectionIds ? "coalesce(mc.collection_ids, ARRAY[]::text[])" : "ARRAY[]::text[]"} AS movie_collection_ids,
      ${includeTvShowIds ? "CASE WHEN c.subject_type='show' THEN ARRAY[c.subject_id] WHEN c.subject_type='tv_episode' THEN ARRAY[tv_episode.show_id] ELSE ARRAY[]::text[] END" : "ARRAY[]::text[]"} AS tv_show_ids,
      ${includePodcastShowIds ? "CASE WHEN c.subject_type='podcast' THEN ARRAY[c.subject_id] WHEN c.subject_type='podcast_episode' THEN ARRAY[podcast_episode.show_id] ELSE ARRAY[]::text[] END" : "ARRAY[]::text[]"} AS podcast_show_ids,
      ${includeMusicArtistIds ? "CASE WHEN c.subject_type='artist' THEN ARRAY[c.subject_id] ELSE coalesce(aa.artist_ids, ARRAY[]::text[]) END" : "ARRAY[]::text[]"} AS music_artist_ids,
      ${includePersonIds ? "CASE c.subject_type WHEN 'book' THEN ba_ids.ids WHEN 'comic' THEN comic_people_ids.ids WHEN 'audiobook' THEN ab_people_ids.ids WHEN 'movie' THEN movie_people_ids.ids WHEN 'show' THEN tv_people_ids.ids WHEN 'tv_episode' THEN tv_people_ids.ids ELSE ARRAY[]::text[] END" : "ARRAY[]::text[]"} AS person_ids,
      ${includeTags ? "coalesce(work_tags.names, ARRAY[]::text[])" : "ARRAY[]::text[]"} AS tags,
      ${includeRating ? "coalesce(ur.canonical_score, ur.rating)" : "NULL::double precision"} AS rating,
      ${includeFormats ? "coalesce(rep_formats.formats, ARRAY[]::text[])" : "ARRAY[]::text[]"} AS formats,
      ${includeLanguage ? "CASE c.subject_type WHEN 'comic' THEN comic_series.language WHEN 'movie' THEN m.original_language WHEN 'podcast' THEN podcast_show.language WHEN 'podcast_episode' THEN podcast_ep_show.language ELSE NULL END" : "NULL::text"} AS language,
      ${includeDuration ? "CASE c.subject_type WHEN 'movie' THEN m.runtime_seconds WHEN 'track' THEN track.duration_seconds WHEN 'podcast_episode' THEN podcast_episode.duration_seconds WHEN 'show' THEN (tv_show.runtime_minutes * 60) ELSE NULL END" : "NULL::int"} AS duration_seconds,
      ${required("updatedAt") ? "CASE c.subject_type WHEN 'book' THEN b.updated_at WHEN 'comic' THEN comic.updated_at WHEN 'audiobook' THEN audiobook.updated_at WHEN 'movie' THEN m.updated_at WHEN 'album' THEN album.updated_at WHEN 'track' THEN track.updated_at WHEN 'show' THEN tv_show.updated_at WHEN 'tv_episode' THEN tv_episode.updated_at ELSE NULL END" : "NULL::timestamptz"} AS updated_at,
      ${required("releaseDate") ? "CASE c.subject_type WHEN 'comic' THEN comic.release_date::text WHEN 'movie' THEN m.release_date WHEN 'album' THEN album.release_date WHEN 'show' THEN tv_show.premiere_date WHEN 'tv_episode' THEN tv_episode.air_date WHEN 'podcast_episode' THEN podcast_episode.published_at::date::text ELSE NULL END" : "NULL::text"} AS release_date,
      ${
        includeAvailability
          ? `EXISTS (
        SELECT 1 FROM creative_work_expressions e
        JOIN creative_work_manifestations manifestation ON manifestation.expression_id=e.id
        JOIN representations representation ON representation.manifestation_id=manifestation.id
        JOIN representation_files representation_file ON representation_file.representation_id=representation.id
        WHERE c.subject_type IN ('book', 'comic', 'audiobook') AND e.work_type=c.subject_type AND e.work_id=c.subject_id AND representation.unavailable_at IS NULL
          AND EXISTS (
            SELECT 1 FROM library_memberships digital_membership
            WHERE digital_membership.user_id=${userParam}
              AND digital_membership.target_type=c.subject_type
              AND digital_membership.target_id=c.subject_id
          )
      )`
          : "false"
      } AS has_digital,
      ${includePhysical ? "coalesce(physical.copies, '[]'::jsonb)" : "'[]'::jsonb"} AS physical_copies,
      ${includePhysical ? "coalesce(jsonb_array_length(physical.copies) > 0, false)" : "false"} AS physical_owned
    FROM candidates c
    ${
      needsBaseMediaJoins
        ? `LEFT JOIN books b ON c.subject_type='book' AND b.id=c.subject_id
    LEFT JOIN comics comic ON c.subject_type='comic' AND comic.id=c.subject_id
    LEFT JOIN comic_series comic_series ON comic_series.id=comic.series_id
    LEFT JOIN audiobooks audiobook ON c.subject_type='audiobook' AND audiobook.id=c.subject_id
    LEFT JOIN movies m ON c.subject_type='movie' AND m.id=c.subject_id
    LEFT JOIN albums album ON c.subject_type='album' AND album.id=c.subject_id
    LEFT JOIN music_tracks track ON c.subject_type='track' AND track.id::text=c.subject_id
    LEFT JOIN music_artists artist ON c.subject_type='artist' AND artist.id=c.subject_id
    LEFT JOIN tv_shows tv_show ON c.subject_type='show' AND tv_show.id=c.subject_id
    LEFT JOIN tv_episodes tv_episode ON c.subject_type='tv_episode' AND tv_episode.id=c.subject_id
    LEFT JOIN podcast_shows podcast_show ON c.subject_type='podcast' AND podcast_show.id=c.subject_id
    LEFT JOIN podcast_episodes podcast_episode ON c.subject_type='podcast_episode' AND podcast_episode.id::text=c.subject_id
    LEFT JOIN podcast_shows podcast_ep_show ON c.subject_type='podcast_episode' AND podcast_ep_show.id=podcast_episode.show_id`
        : ""
    }
    ${
      includeAuthors || includeMusicArtistIds
        ? `LEFT JOIN LATERAL (
      SELECT string_agg(ma.name, ', ' ORDER BY alar.sort_order, alar.id) AS names,
        array_agg(alar.artist_id::text ORDER BY alar.sort_order, alar.id) AS artist_ids
      FROM album_artists alar JOIN music_artists ma ON ma.id=alar.artist_id
      WHERE c.subject_type IN ('album', 'track')
        AND alar.album_id = CASE WHEN c.subject_type='album' THEN c.subject_id ELSE track.album_id END
    ) aa ON true`
        : ""
    }
    ${
      includeAuthors
        ? `LEFT JOIN LATERAL (
      SELECT string_agg(a.name, ', ' ORDER BY a.sort_order, a.id) AS names
      FROM book_authors a WHERE c.subject_type='book' AND a.book_id=c.subject_id
    ) ba ON true
    LEFT JOIN LATERAL (
      SELECT string_agg(person.name, ', ' ORDER BY credit.sort_order, credit.id) AS names
      FROM person_credits credit JOIN people person ON person.id=credit.people_id
      WHERE c.subject_type='comic' AND credit.target_type='comic' AND credit.target_id=c.subject_id
    ) comic_people ON true
    LEFT JOIN LATERAL (
      SELECT string_agg(a.name, ', ' ORDER BY a.sort_order, a.id) AS names
      FROM audiobook_authors a WHERE c.subject_type='audiobook' AND a.audiobook_id=c.subject_id
    ) ab_authors ON true
    LEFT JOIN LATERAL (
      SELECT string_agg(person.name, ', ' ORDER BY credit.sort_order, credit.id) AS names
      FROM person_credits credit JOIN people person ON person.id=credit.people_id
      WHERE c.subject_type='movie' AND credit.target_type='movie' AND credit.target_id=c.subject_id AND lower(credit.role)='director'
    ) md ON true
    LEFT JOIN LATERAL (
      SELECT string_agg(person.name, ', ' ORDER BY credit.sort_order, credit.id) AS names
      FROM person_credits credit JOIN people person ON person.id=credit.people_id
      WHERE c.subject_type IN ('show', 'tv_episode')
        AND credit.target_type='tvShow'
        AND credit.target_id = CASE WHEN c.subject_type='show' THEN c.subject_id ELSE tv_episode.show_id END
        AND lower(credit.role) IN ('creator', 'showrunner', 'director')
    ) tvc ON true`
        : ""
    }
    ${
      includePersonIds
        ? `LEFT JOIN LATERAL (
      SELECT array_agg(a.people_id::text) FILTER (WHERE a.people_id IS NOT NULL) AS ids
      FROM book_authors a WHERE c.subject_type='book' AND a.book_id=c.subject_id
    ) ba_ids ON true
    LEFT JOIN LATERAL (
      SELECT array_agg(credit.people_id::text) AS ids
      FROM person_credits credit
      WHERE c.subject_type='comic' AND credit.target_type='comic' AND credit.target_id=c.subject_id
    ) comic_people_ids ON true
    LEFT JOIN LATERAL (
      SELECT array_agg(pid) AS ids FROM (
        SELECT a.people_id::text AS pid FROM audiobook_authors a WHERE c.subject_type='audiobook' AND a.audiobook_id=c.subject_id AND a.people_id IS NOT NULL
        UNION ALL
        SELECT n.people_id::text AS pid FROM audiobook_narrators n WHERE c.subject_type='audiobook' AND n.audiobook_id=c.subject_id AND n.people_id IS NOT NULL
      ) ab_p
    ) ab_people_ids ON true
    LEFT JOIN LATERAL (
      SELECT array_agg(credit.people_id::text) AS ids
      FROM person_credits credit
      WHERE c.subject_type='movie' AND credit.target_type='movie' AND credit.target_id=c.subject_id
    ) movie_people_ids ON true
    LEFT JOIN LATERAL (
      SELECT array_agg(credit.people_id::text) AS ids
      FROM person_credits credit
      WHERE c.subject_type IN ('show', 'tv_episode')
        AND credit.target_type='tvShow'
        AND credit.target_id = CASE WHEN c.subject_type='show' THEN c.subject_id ELSE tv_episode.show_id END
    ) tv_people_ids ON true`
        : ""
    }
    ${
      includeGenres
        ? `LEFT JOIN LATERAL (
      SELECT array_agg(g.name ORDER BY g.name) AS names
      FROM book_genres g WHERE c.subject_type='book' AND g.book_id=c.subject_id
    ) bg ON true
    LEFT JOIN LATERAL (
      SELECT array_agg(g.name ORDER BY g.name) AS names
      FROM comic_genres g WHERE c.subject_type='comic' AND g.comic_id=c.subject_id
    ) comic_genres ON true
    LEFT JOIN LATERAL (
      SELECT array_agg(g.name ORDER BY g.name) AS names
      FROM audiobook_genres g WHERE c.subject_type='audiobook' AND g.audiobook_id=c.subject_id
    ) ab_genres ON true
    LEFT JOIN LATERAL (
      SELECT array_agg(g.name ORDER BY g.name) AS names
      FROM movie_genres g WHERE c.subject_type='movie' AND g.movie_id=c.subject_id
    ) mg ON true
    LEFT JOIN LATERAL (
      SELECT array_agg(g.name ORDER BY g.name) AS names
      FROM album_genres g
      WHERE c.subject_type IN ('album', 'track')
        AND g.album_id = CASE WHEN c.subject_type='album' THEN c.subject_id ELSE track.album_id END
    ) ag ON true
    LEFT JOIN LATERAL (
      SELECT array_agg(g.name ORDER BY g.name) AS names
      FROM tv_genres g
      WHERE c.subject_type IN ('show', 'tv_episode')
        AND g.show_id = CASE WHEN c.subject_type='show' THEN c.subject_id ELSE tv_episode.show_id END
    ) tvg ON true`
        : ""
    }
    ${
      includeBookSeries
        ? `LEFT JOIN LATERAL (
      SELECT (array_agg(series.name ORDER BY member.position NULLS LAST, member.id))[1] AS name,
        array_agg(series.id::text ORDER BY member.position NULLS LAST, member.id) AS series_ids
      FROM book_series_members member
      JOIN book_series series ON series.id=member.series_id
      WHERE c.subject_type='book' AND member.book_id=c.subject_id
    ) bs ON true`
        : ""
    }
    ${
      includeAudiobookSeries
        ? `LEFT JOIN LATERAL (
      SELECT (array_agg(series.name ORDER BY member.position NULLS LAST, member.id))[1] AS name,
        array_agg(series.id::text ORDER BY member.position NULLS LAST, member.id) AS series_ids
      FROM audiobook_series_members member
      JOIN audiobook_series series ON series.id=member.series_id
      WHERE c.subject_type='audiobook' AND member.audiobook_id=c.subject_id
    ) ab_series ON true`
        : ""
    }
    ${
      includeTags
        ? `LEFT JOIN LATERAL (
      SELECT array_agg(tag_name) AS names FROM (
        SELECT unnest(pt.tags) AS tag_name FROM personal_tags pt
        WHERE pt.user_id=${userParam} AND pt.subject_type=c.subject_type AND pt.subject_id=c.subject_id
        UNION ALL
        SELECT bt.name AS tag_name FROM book_tags bt
        WHERE c.subject_type='book' AND bt.book_id=c.subject_id
        UNION ALL
        SELECT cmt.name AS tag_name FROM comic_metadata_tags cmt
        WHERE c.subject_type='comic' AND cmt.comic_id=c.subject_id
      ) all_tags
    ) work_tags ON true`
        : ""
    }
    ${includeRating ? `LEFT JOIN user_ratings ur ON ur.user_id=${userParam} AND ur.subject_type=c.subject_type AND ur.subject_id=c.subject_id` : ""}
    ${
      includeFormats
        ? `LEFT JOIN LATERAL (
      SELECT array_agg(DISTINCT fmt) AS formats FROM (
        SELECT representation.format AS fmt
        FROM creative_work_expressions e
        JOIN creative_work_manifestations manifestation ON manifestation.expression_id=e.id
        JOIN representations representation ON representation.manifestation_id=manifestation.id
        WHERE c.subject_type IN ('book', 'comic', 'audiobook')
          AND e.work_type=c.subject_type AND e.work_id=c.subject_id
          AND representation.unavailable_at IS NULL
        UNION ALL
        SELECT copy.format AS fmt
        FROM physical_holdings holding
        JOIN physical_copies copy ON copy.holding_id=holding.id
        WHERE holding.user_id=${userParam} AND holding.work_type=c.subject_type AND holding.work_id=c.subject_id
          AND copy.format IS NOT NULL
      ) fmts
    ) rep_formats ON true`
        : ""
    }
    ${
      includeMovieCollections
        ? `LEFT JOIN LATERAL (
      SELECT (array_agg(collection.title ORDER BY item.sort_order, item.id))[1] AS title,
        array_agg(collection.id::text ORDER BY item.sort_order, item.id) AS collection_ids
      FROM movie_collection_items item
      JOIN movie_collections collection ON collection.id=item.collection_id
      WHERE c.subject_type='movie' AND item.movie_id=c.subject_id
    ) mc ON true`
        : ""
    }
    ${required("status") ? `LEFT JOIN (SELECT DISTINCT ON (user_id, work_type, work_id) user_id, work_type, work_id, COALESCE(native_provenance_json->'rawValue', locator_json) AS locator_json FROM representation_progress ORDER BY user_id, work_type, work_id, updated_at DESC) p ON p.user_id=${userParam} AND p.work_type=c.subject_type AND p.work_id=c.subject_id` : ""}
    ${
      includePhysical
        ? `LEFT JOIN LATERAL (
      SELECT jsonb_agg(jsonb_build_object(
        'format', copy.format,
        'location', copy.location,
        'signed', copy.is_signed,
        'onLoan', loan.id IS NOT NULL
      )) AS copies
      FROM physical_holdings holding
      JOIN physical_copies copy ON copy.holding_id=holding.id
      LEFT JOIN physical_copy_loans loan ON loan.copy_id=copy.id AND loan.returned_at IS NULL
      WHERE holding.user_id=${userParam} AND holding.work_type=c.subject_type AND holding.work_id=c.subject_id
    ) physical ON c.subject_type IN ('book', 'comic', 'audiobook', 'movie', 'show', 'album')`
        : ""
    }
  )`;
}
