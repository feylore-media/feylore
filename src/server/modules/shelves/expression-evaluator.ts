import type { ShelfExpression } from "../../../shared/shelf-expression.js";
import type { ShelfRuleOperator } from "../../../shared/shelf-expression.js";
import { isFieldApplicableToSubjectType } from "../../../shared/shelf-rule-fields.js";
import type { ShelfScopeId } from "../../../shared/shelf-scopes.js";
import { subjectTypesForShelfScope } from "../../../shared/shelf-scopes.js";
import type { WorkSubjectType } from "../../../shared/subject.js";
import type { Database } from "../../db/client.js";

export interface SubjectRef {
  subjectType: string;
  subjectId: string;
}

export interface ShelfRuleSet {
  shelfId: string;
  scope: ShelfScopeId;
  expression: ShelfExpression;
}

interface CandidateValues extends SubjectRef {
  addedAt: Date;
  title: string;
  creator: string;
  genre: string[];
  favorite: boolean;
  status: string;
  collection: string;
}

export class ShelfExpressionEvaluator {
  constructor(private readonly db: Database) {}

  /** Evaluate many descendant rules against one viewer-scoped candidate/fact query. */
  async evaluateForShelves(
    userId: string,
    rules: ShelfRuleSet[],
  ): Promise<Map<string, SubjectRef[]>> {
    const output = new Map<string, SubjectRef[]>();
    if (rules.length === 0) return output;

    const { rows } = await this.db.$client.query<CandidateValues>(
      `
      WITH candidate_refs AS (
        SELECT target_type AS subject_type, target_id AS subject_id, added_at, 0 AS source_order
        FROM library_memberships WHERE user_id = $1
        UNION ALL
        SELECT 'book', work_id, created_at, 1
        FROM physical_holdings WHERE user_id = $1 AND work_type = 'book'
      ), ranked_candidates AS (
        SELECT subject_type, subject_id, added_at,
          row_number() OVER (PARTITION BY subject_type, subject_id ORDER BY source_order, added_at) AS row_num
        FROM candidate_refs
      ), candidates AS (
        SELECT subject_type, subject_id, added_at
        FROM ranked_candidates WHERE row_num = 1
      )
      SELECT c.subject_type AS "subjectType", c.subject_id AS "subjectId",
        c.added_at AS "addedAt",
        CASE c.subject_type WHEN 'book' THEN coalesce(b.title, '')
             WHEN 'movie' THEN coalesce(m.title, '') ELSE '' END AS title,
        CASE c.subject_type WHEN 'book' THEN coalesce(ba.names, '')
             WHEN 'movie' THEN coalesce(md.names, '') ELSE '' END AS creator,
        CASE c.subject_type WHEN 'book' THEN coalesce(bg.names, ARRAY[]::text[])
             WHEN 'movie' THEN coalesce(mg.names, ARRAY[]::text[]) ELSE ARRAY[]::text[] END AS genre,
        EXISTS (SELECT 1 FROM user_favorites f WHERE f.user_id=$1 AND f.subject_type=c.subject_type AND f.subject_id=c.subject_id) AS favorite,
        CASE WHEN p.subject_id IS NULL THEN 'unread'
             WHEN coalesce((p.locator_json->>'completed')::boolean, false) THEN 'completed'
             ELSE 'in_progress' END AS status,
        CASE c.subject_type WHEN 'book' THEN coalesce(bs.name, '')
             WHEN 'movie' THEN coalesce(mc.title, '') ELSE '' END AS collection
      FROM candidates c
      LEFT JOIN books b ON c.subject_type='book' AND b.id=c.subject_id
      LEFT JOIN movies m ON c.subject_type='movie' AND m.id=c.subject_id
      LEFT JOIN LATERAL (
        SELECT string_agg(a.name, ', ' ORDER BY a.sort_order, a.id) AS names
        FROM book_authors a WHERE c.subject_type='book' AND a.book_id=c.subject_id
      ) ba ON true
      LEFT JOIN LATERAL (
        SELECT string_agg(person.name, ', ' ORDER BY credit.sort_order, credit.id) AS names
        FROM movie_credits credit JOIN movie_people person ON person.id=credit.person_id
        WHERE c.subject_type='movie' AND credit.movie_id=c.subject_id AND credit.role='director'
      ) md ON true
      LEFT JOIN LATERAL (
        SELECT array_agg(g.name ORDER BY g.name) AS names
        FROM book_genres g WHERE c.subject_type='book' AND g.book_id=c.subject_id
      ) bg ON true
      LEFT JOIN LATERAL (
        SELECT array_agg(g.name ORDER BY g.name) AS names
        FROM movie_genres g WHERE c.subject_type='movie' AND g.movie_id=c.subject_id
      ) mg ON true
      LEFT JOIN LATERAL (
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
      ) mc ON true
      LEFT JOIN user_progress p ON p.user_id=$1 AND p.subject_type=c.subject_type AND p.subject_id=c.subject_id
    `,
      [userId],
    );

    const candidates = rows.map((row) => ({
      ...row,
      addedAt: new Date(row.addedAt),
    }));
    for (const rule of rules) {
      const allowed = new Set(subjectTypesForShelfScope(rule.scope));
      const matched = candidates
        .filter(
          (candidate) =>
            allowed.has(candidate.subjectType as WorkSubjectType) &&
            this.matchesValues(candidate, rule.expression),
        )
        .map(({ subjectType, subjectId }) => ({ subjectType, subjectId }));
      output.set(rule.shelfId, matched);
    }
    return output;
  }

  private matchesValues(
    candidate: CandidateValues,
    node: ShelfExpression,
  ): boolean {
    if (node.type === "group") {
      return node.operator === "and"
        ? node.children.every((child) => this.matchesValues(candidate, child))
        : node.children.some((child) => this.matchesValues(candidate, child));
    }
    if (!isFieldApplicableToSubjectType(node.field, candidate.subjectType)) {
      return false;
    }
    const values: Record<string, unknown> = {
      title: candidate.title,
      creator: candidate.creator,
      genre: candidate.genre,
      favorite: candidate.favorite,
      addedAt: candidate.addedAt.toISOString(),
      status: candidate.status,
      collection: candidate.collection,
    };
    const actual = values[node.field];
    if (node.field === "genre") {
      return matchGenre(actual as string[], node.operator, node.value);
    }
    return this.compare(node.operator, actual, node.value);
  }

  async evaluateForUser(
    userId: string,
    scope: ShelfScopeId,
    expression: ShelfExpression,
  ): Promise<SubjectRef[]> {
    return (
      (
        await this.evaluateForShelves(userId, [
          { shelfId: "single", scope, expression },
        ])
      ).get("single") ?? []
    );
  }

  private compare(
    operator: ShelfRuleOperator,
    actual: unknown,
    expected: unknown,
  ): boolean {
    switch (operator) {
      case "eq":
        return actual === expected;
      case "neq":
        return actual !== expected;
      case "contains": {
        if (typeof actual !== "string" || typeof expected !== "string") {
          return false;
        }
        return actual.toLowerCase().includes(expected.toLowerCase());
      }
      case "in": {
        if (!Array.isArray(expected)) return false;
        return expected.includes(actual);
      }
      case "gt":
        return compareScalar(actual, expected) > 0;
      case "gte":
        return compareScalar(actual, expected) >= 0;
      case "lt":
        return compareScalar(actual, expected) < 0;
      case "lte":
        return compareScalar(actual, expected) <= 0;
      default:
        return false;
    }
  }
}

function compareScalar(a: unknown, b: unknown): number {
  if (typeof a === "string" && typeof b === "string") {
    return a.localeCompare(b);
  }
  if (typeof a === "number" && typeof b === "number") {
    return a - b;
  }
  return String(a).localeCompare(String(b));
}

function matchGenre(
  genres: string[],
  operator: ShelfRuleOperator,
  expected: unknown,
): boolean {
  const needle = String(expected).toLowerCase();
  if (operator === "eq" || operator === "contains") {
    return genres.some((g) => g.toLowerCase().includes(needle));
  }
  if (operator === "in" && Array.isArray(expected)) {
    return genres.some((g) =>
      expected.map(String).some((e) => g.toLowerCase() === e.toLowerCase()),
    );
  }
  return false;
}
