import type { ShelfRuleOperator } from "./shelf-expression.js";
import type { WorkSubjectType } from "./subject.js";
import { WORK_SUBJECT_TYPES } from "./subject.js";
import type { ShelfScopeId } from "./shelf-scopes.js";
import { subjectTypesForShelfScope } from "./shelf-scopes.js";

export const SHELF_RULE_FIELD_IDS = [
  "title",
  "creator",
  "genre",
  "favorite",
  "addedAt",
  "status",
  "collection",
  "bookSeriesId",
  "movieCollectionId",
  "inLibrary",
  "availability",
  "physicalOwned",
  "physicalFormat",
  "physicalLocation",
  "onLoan",
  "signed",
] as const;

export type ShelfRuleFieldId = (typeof SHELF_RULE_FIELD_IDS)[number];

export const SHELF_READING_STATUSES = [
  "unread",
  "in_progress",
  "completed",
] as const;

export type ShelfReadingStatus = (typeof SHELF_READING_STATUSES)[number];

const PROGRESS_TYPES: WorkSubjectType[] = [
  "book",
  "comic",
  "audiobook",
  "movie",
  "show",
  "tv_episode",
  "podcast_episode",
];

export type ShelfRuleContext =
  | "media_metadata"
  | "viewer_activity"
  | "library_membership"
  | "external_metadata"
  | "temporal"
  | "ownership"
  | "availability";

export interface ShelfRuleFieldDefinition {
  id: ShelfRuleFieldId;
  label: string;
  applicableSubjectTypes: readonly WorkSubjectType[];
  operators: readonly ShelfRuleOperator[];
  context: ShelfRuleContext;
}

const TEXT_OPS: ShelfRuleOperator[] = ["contains", "eq"];
const EQ_OPS: ShelfRuleOperator[] = ["eq", "neq"];
const DATE_OPS: ShelfRuleOperator[] = ["eq", "gt", "gte", "lt", "lte"];
const COMPILED_TEXT_TYPES: WorkSubjectType[] = [
  "book",
  "comic",
  "movie",
  "show",
  "tv_episode",
  "album",
  "track",
  "podcast",
  "podcast_episode",
];

export const SHELF_RULE_FIELDS: ShelfRuleFieldDefinition[] = [
  {
    id: "title",
    label: "Title",
    applicableSubjectTypes: COMPILED_TEXT_TYPES,
    operators: TEXT_OPS,
    context: "media_metadata",
  },
  {
    id: "creator",
    label: "Creator",
    applicableSubjectTypes: [
      "book",
      "comic",
      "movie",
      "show",
      "tv_episode",
      "album",
      "track",
      "podcast",
      "podcast_episode",
    ],
    operators: TEXT_OPS,
    context: "media_metadata",
  },
  {
    id: "genre",
    label: "Genre",
    applicableSubjectTypes: [
      "book",
      "comic",
      "movie",
      "show",
      "tv_episode",
      "album",
      "track",
      "podcast",
      "podcast_episode",
    ],
    operators: ["eq", "contains", "in"],
    context: "media_metadata",
  },
  {
    id: "favorite",
    label: "Favorite",
    applicableSubjectTypes: WORK_SUBJECT_TYPES,
    operators: ["eq"],
    context: "viewer_activity",
  },
  {
    id: "addedAt",
    label: "Date added",
    applicableSubjectTypes: WORK_SUBJECT_TYPES,
    operators: DATE_OPS,
    context: "temporal",
  },
  {
    id: "status",
    label: "Status",
    applicableSubjectTypes: PROGRESS_TYPES,
    operators: EQ_OPS,
    context: "viewer_activity",
  },
  {
    id: "collection",
    label: "Collection",
    applicableSubjectTypes: ["book", "comic", "movie"],
    operators: TEXT_OPS,
    context: "media_metadata",
  },
  {
    id: "bookSeriesId",
    label: "Book series ID",
    applicableSubjectTypes: ["book"],
    operators: ["eq"],
    context: "media_metadata",
  },
  {
    id: "movieCollectionId",
    label: "Movie collection ID",
    applicableSubjectTypes: ["movie"],
    operators: ["eq"],
    context: "media_metadata",
  },
  {
    id: "inLibrary",
    label: "Accessible in my library",
    applicableSubjectTypes: WORK_SUBJECT_TYPES,
    operators: ["eq"],
    context: "library_membership",
  },
  {
    id: "availability",
    label: "Availability",
    applicableSubjectTypes: ["book", "comic"],
    operators: ["eq"],
    context: "availability",
  },
  {
    id: "physicalOwned",
    label: "Physical copy owned",
    applicableSubjectTypes: ["book", "comic", "album"],
    operators: ["eq"],
    context: "ownership",
  },
  {
    id: "physicalFormat",
    label: "Physical format",
    applicableSubjectTypes: ["book", "comic", "album"],
    operators: TEXT_OPS,
    context: "ownership",
  },
  {
    id: "physicalLocation",
    label: "Physical location",
    applicableSubjectTypes: ["book", "comic", "album"],
    operators: TEXT_OPS,
    context: "ownership",
  },
  {
    id: "onLoan",
    label: "On loan",
    applicableSubjectTypes: ["book", "comic", "album"],
    operators: ["eq"],
    context: "ownership",
  },
  {
    id: "signed",
    label: "Signed copy",
    applicableSubjectTypes: ["book", "comic", "album"],
    operators: ["eq"],
    context: "ownership",
  },
];

const FIELD_MAP = new Map(SHELF_RULE_FIELDS.map((f) => [f.id, f]));

export function getShelfRuleField(
  fieldId: string,
): ShelfRuleFieldDefinition | undefined {
  return FIELD_MAP.get(fieldId as ShelfRuleFieldId);
}

export function isFieldApplicableToSubjectType(
  fieldId: string,
  subjectType: string,
): boolean {
  const field = getShelfRuleField(fieldId);
  if (!field) return false;
  return field.applicableSubjectTypes.includes(subjectType as WorkSubjectType);
}

export function getRuleFieldsForScope(
  scope: ShelfScopeId,
): ShelfRuleFieldDefinition[] {
  const types = new Set(subjectTypesForShelfScope(scope));
  return SHELF_RULE_FIELDS.filter((f) =>
    f.applicableSubjectTypes.some((t) => types.has(t)),
  );
}

export function validateShelfExpressionForScope(
  expression: import("./shelf-expression.js").ShelfExpression,
  scope: ShelfScopeId,
): string[] {
  const supportedTypes = new Set(subjectTypesForShelfScope(scope));
  const errors: string[] = [];
  const visit = (
    node: import("./shelf-expression.js").ShelfExpression,
    depth: number,
  ) => {
    if (depth > 8) {
      errors.push("Expression nesting exceeds the supported depth of 8");
      return;
    }
    if (node.type === "group") {
      for (const child of node.children) visit(child, depth + 1);
      return;
    }
    const field = getShelfRuleField(node.field);
    if (!field) {
      errors.push(`Unsupported filter field: ${node.field}`);
      return;
    }
    if (!field.operators.includes(node.operator)) {
      errors.push(`Unsupported operator ${node.operator} for ${node.field}`);
    }
    if (
      !field.applicableSubjectTypes.some((type) => supportedTypes.has(type))
    ) {
      errors.push(`Filter ${node.field} is not supported for ${scope}`);
    }
    if (
      node.field === "addedAt" &&
      (typeof node.value !== "string" ||
        Number.isNaN(Date.parse(node.value))) &&
      !isRelativeDateValue(node.value)
    ) {
      errors.push("Date added filters require an ISO date or relative period");
    }
    if (node.field === "favorite" && typeof node.value !== "boolean") {
      errors.push("Favorite filters require a boolean value");
    }
    if (node.field === "inLibrary" && typeof node.value !== "boolean") {
      errors.push("Library membership filters require a boolean value");
    }
    if (
      node.field === "genre" &&
      node.operator === "in" &&
      (!Array.isArray(node.value) ||
        node.value.some((item) => typeof item !== "string"))
    ) {
      errors.push("Genre 'in' filters require a list of values");
    }
    if (
      ["title", "creator", "genre", "collection"].includes(node.field) &&
      node.operator !== "in" &&
      typeof node.value !== "string"
    ) {
      errors.push(`Filter ${node.field} requires a text value`);
    }
    if (
      node.field === "bookSeriesId" &&
      (typeof node.value !== "string" || !/^[0-9a-f-]{36}$/i.test(node.value))
    ) {
      errors.push("Book series filters require a stable series ID");
    }
    if (
      node.field === "movieCollectionId" &&
      (typeof node.value !== "string" || !/^[a-z0-9]{6}$/.test(node.value))
    ) {
      errors.push("Movie collection filters require a stable collection ID");
    }
    if (
      node.field === "status" &&
      (typeof node.value !== "string" ||
        !SHELF_READING_STATUSES.includes(node.value as ShelfReadingStatus))
    ) {
      errors.push("Status filters require a supported reading status");
    }
    if (
      node.field === "availability" &&
      ![
        "accessible-digital",
        "accessible-digital-and-physical",
        "physical-only",
        "all",
      ].includes(String(node.value))
    ) {
      errors.push("Availability filters require a supported value");
    }
    if (
      ["physicalOwned", "onLoan", "signed"].includes(node.field) &&
      typeof node.value !== "boolean"
    ) {
      errors.push(`Filter ${node.field} requires a boolean value`);
    }
  };
  visit(expression, 0);
  return [...new Set(errors)];
}

export function isRelativeDateValue(value: unknown): value is {
  type: "relative";
  amount: number;
  unit: "day" | "week" | "month" | "year";
} {
  if (!value || typeof value !== "object") return false;
  const candidate = value as Record<string, unknown>;
  return (
    candidate.type === "relative" &&
    typeof candidate.amount === "number" &&
    Number.isInteger(candidate.amount) &&
    candidate.amount >= 0 &&
    candidate.amount <= 36500 &&
    ["day", "week", "month", "year"].includes(String(candidate.unit))
  );
}
