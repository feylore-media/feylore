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

export type SqlParameter = (value: unknown, cast?: string) => string;

const VALUE_COLUMNS: Record<string, string> = {
  title: "candidate.title",
  creator: "candidate.creator",
  genre: "candidate.genre",
  favorite: "candidate.favorite",
  addedAt: "candidate.added_at",
  status: "candidate.status",
  collection: "candidate.collection",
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
  return compileNode(expression, parameter);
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

  const applicable = parameter(field.applicableSubjectTypes, "text[]");
  const value = node.value;
  const contextGuard = `candidate.subject_type = ANY(${applicable})`;

  if (node.field === "inLibrary") {
    return node.value === true ? contextGuard : "FALSE";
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

  if (PHYSICAL_COPY_FIELDS.has(node.field)) {
    return compilePhysicalCopyGroup([node], parameter);
  }

  const column = VALUE_COLUMNS[node.field];
  if (!column) return "FALSE";

  if (node.field === "addedAt") {
    const threshold = compileDateValue(value, parameter);
    return `(${contextGuard} AND ${compileOperator(column, node.operator, threshold)})`;
  }

  if (node.field === "genre") {
    if (node.operator === "in" && Array.isArray(value)) {
      const expected = parameter(value.map(String), "text[]");
      return `(${contextGuard} AND EXISTS (
        SELECT 1 FROM unnest(${column}) AS genre_value
        WHERE lower(genre_value) = ANY(SELECT lower(v) FROM unnest(${expected}) AS v)
      ))`;
    }
    if (typeof value !== "string") return "FALSE";
    const needle = parameter(value.toLowerCase());
    return `(${contextGuard} AND EXISTS (
      SELECT 1 FROM unnest(${column}) AS genre_value
      WHERE position(${needle} in lower(genre_value)) > 0
    ))`;
  }

  if (node.field === "favorite") {
    if (typeof value !== "boolean") return "FALSE";
    const expected = parameter(value, "boolean");
    return `(${contextGuard} AND ${column} = ${expected})`;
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
): string {
  const required = (field: string) =>
    !requiredFields || requiredFields.has(field);
  const includeAuthors = required("creator");
  const includeGenres = required("genre");
  const includeCollections = required("collection");
  const includeAvailability = required("availability");
  const includePhysical = [
    "physicalOwned",
    "physicalFormat",
    "physicalLocation",
    "onLoan",
    "signed",
  ].some(required);
  return `candidate_refs AS (
    SELECT target_type::text AS subject_type, target_id::text AS subject_id, added_at, 0 AS source_order
    FROM library_memberships WHERE user_id = ${userParam} AND target_type NOT IN ('track','artist')
    UNION ALL
    SELECT 'book'::text, work_id::text, created_at, 1
    FROM physical_holdings WHERE user_id = ${userParam} AND work_type = 'book'
    UNION ALL
    SELECT 'track'::text, track.id::text, album_membership.added_at, 0
    FROM music_tracks track
    JOIN library_memberships album_membership
      ON album_membership.target_type='album' AND album_membership.target_id=track.album_id AND album_membership.user_id=${userParam}
    UNION ALL
    SELECT 'artist'::text, association.artist_id::text, album_membership.added_at, 0
    FROM album_artists association
    JOIN library_memberships album_membership
      ON album_membership.target_type='album' AND album_membership.target_id=association.album_id AND album_membership.user_id=${userParam}
  ), ranked_candidates AS (
    SELECT subject_type, subject_id, added_at,
      row_number() OVER (PARTITION BY subject_type, subject_id ORDER BY source_order, added_at) AS row_num
    FROM candidate_refs
  ), candidates AS (
    SELECT subject_type, subject_id, added_at FROM ranked_candidates WHERE row_num = 1
  ), candidate_values AS (
    SELECT c.subject_type, c.subject_id, c.added_at,
      ${required("title") ? "CASE c.subject_type WHEN 'book' THEN b.title WHEN 'movie' THEN m.title ELSE NULL END" : "NULL::text"} AS title,
      ${includeAuthors ? "CASE c.subject_type WHEN 'book' THEN ba.names WHEN 'movie' THEN md.names ELSE NULL END" : "NULL::text"} AS creator,
      ${includeGenres ? "CASE c.subject_type WHEN 'book' THEN bg.names WHEN 'movie' THEN mg.names ELSE NULL END" : "NULL::text[]"} AS genre,
      ${required("favorite") ? `EXISTS (SELECT 1 FROM user_favorites f WHERE f.user_id=${userParam} AND f.subject_type=c.subject_type AND f.subject_id=c.subject_id)` : "false"} AS favorite,
      ${
        required("status")
          ? `CASE WHEN p.subject_id IS NULL THEN 'unread'
           WHEN coalesce((p.locator_json->>'completed')::boolean, false) THEN 'completed'
           ELSE 'in_progress' END`
          : "NULL::text"
      } AS status,
      ${includeCollections ? "CASE c.subject_type WHEN 'book' THEN bs.name WHEN 'movie' THEN mc.title ELSE NULL END" : "NULL::text"} AS collection,
      ${required("updatedAt") ? "CASE c.subject_type WHEN 'book' THEN b.updated_at WHEN 'movie' THEN m.updated_at ELSE NULL END" : "NULL::timestamptz"} AS updated_at,
      ${required("releaseDate") ? "CASE c.subject_type WHEN 'movie' THEN m.release_date ELSE NULL END" : "NULL::text"} AS release_date,
      ${
        includeAvailability
          ? `EXISTS (
        SELECT 1 FROM creative_work_expressions e
        JOIN creative_work_manifestations manifestation ON manifestation.expression_id=e.id
        JOIN representations representation ON representation.manifestation_id=manifestation.id
        JOIN representation_files representation_file ON representation_file.representation_id=representation.id
        WHERE e.work_type='book' AND e.work_id=c.subject_id AND representation.unavailable_at IS NULL
      )`
          : "false"
      } AS has_digital,
      ${includePhysical ? "coalesce(physical.copies, '[]'::jsonb)" : "'[]'::jsonb"} AS physical_copies,
      ${includePhysical ? "coalesce(jsonb_array_length(physical.copies) > 0, false)" : "false"} AS physical_owned
    FROM candidates c
    LEFT JOIN books b ON c.subject_type='book' AND b.id=c.subject_id
    LEFT JOIN movies m ON c.subject_type='movie' AND m.id=c.subject_id
    ${
      includeAuthors
        ? `LEFT JOIN LATERAL (
      SELECT string_agg(a.name, ', ' ORDER BY a.sort_order, a.id) AS names
      FROM book_authors a WHERE c.subject_type='book' AND a.book_id=c.subject_id
    ) ba ON true
    LEFT JOIN LATERAL (
      SELECT string_agg(person.name, ', ' ORDER BY credit.sort_order, credit.id) AS names
      FROM movie_credits credit JOIN movie_people person ON person.id=credit.person_id
      WHERE c.subject_type='movie' AND credit.movie_id=c.subject_id AND credit.role='director'
    ) md ON true`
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
      FROM movie_genres g WHERE c.subject_type='movie' AND g.movie_id=c.subject_id
    ) mg ON true`
        : ""
    }
    ${
      includeCollections
        ? `LEFT JOIN LATERAL (
      SELECT series.name FROM book_series_members member
      JOIN book_series series ON series.id=member.series_id
      WHERE c.subject_type='book' AND member.book_id=c.subject_id
      ORDER BY member.position NULLS LAST, member.id LIMIT 1
    ) bs ON true
    LEFT JOIN LATERAL (
      SELECT collection.title FROM movie_collection_items item
      JOIN movie_collections collection ON collection.id=item.collection_id
      WHERE c.subject_type='movie' AND item.movie_id=c.subject_id
      ORDER BY item.sort_order, item.id LIMIT 1
    ) mc ON true`
        : ""
    }
    ${required("status") ? `LEFT JOIN user_progress p ON p.user_id=${userParam} AND p.subject_type=c.subject_type AND p.subject_id=c.subject_id` : ""}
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
      WHERE holding.user_id=${userParam} AND holding.work_type='book' AND holding.work_id=c.subject_id
    ) physical ON c.subject_type='book'`
        : ""
    }
  )`;
}
