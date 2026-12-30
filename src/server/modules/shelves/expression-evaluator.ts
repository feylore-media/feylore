import type { ShelfExpression } from "../../../shared/shelf-expression.js";
import {
  subjectTypesForShelfScope,
  type ShelfScopeId,
} from "../../../shared/shelf-scopes.js";
import type { ShelfSortLevel } from "../../../shared/shelf-sort.js";
import type { Database } from "../../db/client.js";
import {
  buildCandidateValuesCtes,
  compileLibraryFilter,
} from "./filter-compiler.js";

export interface SubjectRef {
  subjectType: string;
  subjectId: string;
}

export interface ShelfRuleSet {
  shelfId: string;
  scope: ShelfScopeId;
  expression: ShelfExpression;
}

const SUBJECT_RULE_BATCH_SIZE = 250;

function collectRuleFields(node: ShelfExpression, fields: Set<string>) {
  if (node.type === "rule") {
    fields.add(node.field);
    return;
  }
  for (const child of node.children) collectRuleFields(child, fields);
}

export class ShelfExpressionEvaluator {
  constructor(private readonly db: Database) {}

  /** Compile every Shelf predicate into one viewer-scoped SQL statement. */
  async evaluateForShelves(
    userId: string,
    rules: ShelfRuleSet[],
  ): Promise<Map<string, SubjectRef[]>> {
    const output = new Map(
      rules.map((rule) => [rule.shelfId, [] as SubjectRef[]]),
    );
    if (rules.length === 0) return output;

    const values: unknown[] = [userId];
    const parameter = (value: unknown, cast?: string) => {
      values.push(value);
      return `$${values.length}${cast ? `::${cast}` : ""}`;
    };
    const unions = rules.map((rule) => {
      const shelfId = parameter(rule.shelfId, "uuid");
      let predicate = "FALSE";
      try {
        predicate = compileLibraryFilter(
          rule.expression,
          rule.scope,
          parameter,
        );
      } catch {
        // Invalid legacy rules fail closed; they never become an unrestricted match.
      }
      return `SELECT ${shelfId} AS shelf_id, candidate.subject_type, candidate.subject_id
        FROM candidate_values candidate WHERE ${predicate}`;
    });
    const { rows } = await this.db.$client.query<{
      shelf_id: string;
      subject_type: string;
      subject_id: string;
    }>(
      `WITH ${buildCandidateValuesCtes()}, rule_matches AS (${unions.join(" UNION ALL ")})
       SELECT DISTINCT shelf_id, subject_type, subject_id FROM rule_matches`,
      values,
    );
    for (const row of rows) {
      output.get(row.shelf_id)?.push({
        subjectType: row.subject_type,
        subjectId: row.subject_id,
      });
    }
    return output;
  }

  /** Evaluate saved rules against one already-authorized identity, in bounded set batches. */
  async evaluateForSubject(
    userId: string,
    subject: SubjectRef,
    rules: ShelfRuleSet[],
  ): Promise<Set<string>> {
    const matched = new Set<string>();
    for (
      let offset = 0;
      offset < rules.length;
      offset += SUBJECT_RULE_BATCH_SIZE
    ) {
      const batch = rules.slice(offset, offset + SUBJECT_RULE_BATCH_SIZE);
      const values: unknown[] = [
        userId,
        subject.subjectType,
        subject.subjectId,
      ];
      const parameter = (value: unknown, cast?: string) => {
        values.push(value);
        return `$${values.length}${cast ? `::${cast}` : ""}`;
      };
      const requiredFields = new Set<string>();
      for (const rule of batch)
        collectRuleFields(rule.expression, requiredFields);
      const unions = batch.map((rule) => {
        const shelfId = parameter(rule.shelfId, "uuid");
        let predicate = "FALSE";
        try {
          predicate = compileLibraryFilter(
            rule.expression,
            rule.scope,
            parameter,
          );
        } catch {
          // Unsupported persisted rules remain nonmatching.
        }
        return `SELECT ${shelfId} AS shelf_id FROM candidate_values candidate WHERE ${predicate}`;
      });
      const { rows } = await this.db.$client.query<{ shelf_id: string }>(
        `WITH ${buildCandidateValuesCtes("$1", requiredFields, {
          subjectTypeParam: "$2",
          subjectIdParam: "$3",
        })}, matches AS (${unions.join(" UNION ALL ")})
         SELECT DISTINCT shelf_id FROM matches`,
        values,
      );
      for (const row of rows) matched.add(row.shelf_id);
    }
    return matched;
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

  async previewForUser(
    userId: string,
    scope: ShelfScopeId,
    expression: ShelfExpression,
    sampleLimit = 8,
  ): Promise<{ total: number; sample: SubjectRef[] }> {
    const values: unknown[] = [userId];
    const parameter = (value: unknown, cast?: string) => {
      values.push(value);
      return `$${values.length}${cast ? `::${cast}` : ""}`;
    };
    const predicate = compileLibraryFilter(expression, scope, parameter);
    const limit = parameter(sampleLimit, "int");
    const requiredFields = new Set<string>(["title"]);
    collectRuleFields(expression, requiredFields);
    const allowedSubjectTypes = new Set(subjectTypesForShelfScope(scope));
    const { rows } = await this.db.$client.query<{
      total: string;
      sample: Array<SubjectRef & { title: string | null }>;
    }>(
      `WITH ${buildCandidateValuesCtes("$1", requiredFields, undefined, { allowedSubjectTypes })}, matches AS (
        SELECT candidate.subject_type AS "subjectType", candidate.subject_id AS "subjectId", candidate.title
        FROM candidate_values candidate WHERE ${predicate}
      ) SELECT (SELECT count(*) FROM matches)::text AS total,
        coalesce((SELECT jsonb_agg(jsonb_build_object('subjectType', "subjectType", 'subjectId', "subjectId", 'title', title)
          ORDER BY "subjectType", "subjectId") FROM (SELECT * FROM matches ORDER BY "subjectType", "subjectId" LIMIT ${limit}) sampled), '[]'::jsonb) AS sample`,
      values,
    );
    return {
      total: Number(rows[0]?.total ?? 0),
      sample: rows[0]?.sample ?? [],
    };
  }

  async snapshotForShelf(
    userId: string,
    shelfId: string,
    scope: ShelfScopeId,
    expression: ShelfExpression,
    sortLevels: ShelfSortLevel[] = [],
  ): Promise<number> {
    const values: unknown[] = [userId, shelfId];
    const parameter = (value: unknown, cast?: string) => {
      values.push(value);
      return `$${values.length}${cast ? `::${cast}` : ""}`;
    };
    const predicate = compileLibraryFilter(expression, scope, parameter);
    const sortColumns: Record<ShelfSortLevel["field"], string> = {
      title: "candidate.title",
      addedAt: "candidate.added_at",
      updatedAt: "candidate.updated_at",
      creator: "candidate.creator",
      releaseDate: "candidate.release_date",
      status: "candidate.status",
      manualOrder: "candidate.title",
    };
    const orderBy = sortLevels.length
      ? `${sortLevels.map((level) => `${sortColumns[level.field]} ${level.order.toUpperCase()} NULLS LAST`).join(", ")}, candidate.subject_type, candidate.subject_id`
      : "candidate.title NULLS LAST, candidate.subject_type, candidate.subject_id";
    const requiredFields = new Set<string>();
    collectRuleFields(expression, requiredFields);
    for (const level of sortLevels) {
      if (level.field !== "manualOrder") requiredFields.add(level.field);
    }
    const allowedSubjectTypes = new Set(subjectTypesForShelfScope(scope));
    const { rows } = await this.db.$client.query<{ total: string }>(
      `WITH ${buildCandidateValuesCtes("$1", requiredFields, undefined, { allowedSubjectTypes })}, matched AS (
        SELECT candidate.subject_type, candidate.subject_id, candidate.added_at,
          row_number() OVER (ORDER BY ${orderBy}) - 1 AS sort_order
        FROM candidate_values candidate WHERE ${predicate}
      ), inserted AS (
        INSERT INTO shelf_items (shelf_id, subject_type, subject_id, sort_order, added_at)
        SELECT $2::uuid, subject_type, subject_id, sort_order, added_at FROM matched
        ON CONFLICT DO NOTHING RETURNING 1
      ) SELECT count(*)::text AS total FROM inserted`,
      values,
    );
    return Number(rows[0]?.total ?? 0);
  }
}
