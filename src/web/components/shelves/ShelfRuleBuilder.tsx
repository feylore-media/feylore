import { useTranslation } from "react-i18next";
import type { ShelfExpression } from "@shared/shelf-expression";
import type { ShelfRuleFieldDefinition } from "@shared/shelf-rule-fields";
import { isRelativeDateValue } from "@shared/shelf-rule-fields";
import { Button, Input, Select } from "../primitives";
import styles from "./shelf-editor.module.css";
import { CloseIconButton } from "../icons/UiIconButtons";

interface ShelfRuleBuilderProps {
  expression: ShelfExpression | null;
  fields: ShelfRuleFieldDefinition[];
  onChange: (expr: ShelfExpression | null) => void;
}

function defaultRule(fields: ShelfRuleFieldDefinition[]): ShelfExpression {
  const first = fields[0];
  return {
    type: "rule",
    field: first?.id ?? "title",
    operator: "contains",
    value: "",
  };
}

function defaultGroup(fields: ShelfRuleFieldDefinition[]): ShelfExpression {
  return {
    type: "group",
    operator: "and",
    children: [defaultRule(fields)],
  };
}

export function ShelfRuleBuilder({
  expression,
  fields,
  onChange,
}: ShelfRuleBuilderProps) {
  const { t } = useTranslation("shelves");

  function handleAddRule() {
    if (!expression) {
      onChange(defaultGroup(fields));
      return;
    }
    if (expression.type === "group") {
      onChange({
        ...expression,
        children: [...expression.children, defaultRule(fields)],
      });
    }
  }

  function handleClear() {
    onChange(null);
  }

  return (
    <section
      className={styles.section}
      aria-labelledby="shelf-membership-heading"
    >
      <div className={styles.sectionHeaderRow}>
        <h3 id="shelf-membership-heading" className={styles.sectionTitle}>
          {t("sectionMembership")}
        </h3>
        {expression && (
          <button
            type="button"
            className={styles.textAction}
            onClick={handleClear}
          >
            {t("clearRules")}
          </button>
        )}
      </div>

      {!expression ? (
        <>
          <p className={styles.emptyState}>{t("noAutomaticRules")}</p>
          <button
            type="button"
            className={styles.addAction}
            onClick={handleAddRule}
          >
            + {t("addRule")}
          </button>
        </>
      ) : (
        <>
          <p className={styles.sectionLead}>{t("membershipLead")}</p>
          <div className={styles.ruleBuilder}>
            {expression.type === "group" ? (
              <RuleGroup
                expression={expression}
                fields={fields}
                nested={false}
                onChange={onChange}
                onRemove={() => onChange(null)}
              />
            ) : (
              <RuleRow
                expression={expression}
                fields={fields}
                onChange={onChange}
                onRemove={() => onChange(null)}
              />
            )}
          </div>
        </>
      )}
    </section>
  );
}

function RuleGroup({
  expression,
  fields,
  nested,
  onChange,
  onRemove,
}: {
  expression: Extract<ShelfExpression, { type: "group" }>;
  fields: ShelfRuleFieldDefinition[];
  nested: boolean;
  onChange: (expr: ShelfExpression | null) => void;
  onRemove?: () => void;
}) {
  const { t } = useTranslation("shelves");

  function updateChild(index: number, updated: ShelfExpression | null) {
    const children = [...expression.children];
    if (updated === null) {
      children.splice(index, 1);
      if (children.length === 0) {
        onRemove?.();
        return;
      }
      onChange({ ...expression, children });
      return;
    }
    children[index] = updated;
    onChange({ ...expression, children });
  }

  function addRule() {
    onChange({
      ...expression,
      children: [...expression.children, defaultRule(fields)],
    });
  }

  function addGroup() {
    onChange({
      ...expression,
      children: [...expression.children, defaultGroup(fields)],
    });
  }

  return (
    <div className={nested ? styles.ruleGroupNested : styles.ruleGroup}>
      <Select
        className={styles.groupOperator}
        value={expression.operator}
        aria-label={t("groupOperator")}
        onChange={(e) =>
          onChange({
            ...expression,
            operator: e.target.value as "and" | "or",
          })
        }
      >
        <option value="and">{t("allOfThese")}</option>
        <option value="or">{t("anyOfThese")}</option>
      </Select>

      {expression.children.map((child, i) =>
        child.type === "group" ? (
          <RuleGroup
            key={i}
            expression={child}
            fields={fields}
            nested
            onChange={(updated) => updateChild(i, updated)}
            onRemove={() => updateChild(i, null)}
          />
        ) : (
          <RuleRow
            key={i}
            expression={child}
            fields={fields}
            onChange={(updated) => updateChild(i, updated)}
            onRemove={() => updateChild(i, null)}
          />
        ),
      )}

      <div className={styles.ruleActions}>
        <button type="button" className={styles.addAction} onClick={addRule}>
          + {t("addRule")}
        </button>
        <button type="button" className={styles.addAction} onClick={addGroup}>
          + {t("addGroup")}
        </button>
      </div>
    </div>
  );
}

function RuleRow({
  expression,
  fields,
  onChange,
  onRemove,
}: {
  expression: Extract<ShelfExpression, { type: "rule" }>;
  fields: ShelfRuleFieldDefinition[];
  onChange: (expr: ShelfExpression) => void;
  onRemove?: () => void;
}) {
  const { t } = useTranslation("shelves");
  const fieldDef = fields.find((f) => f.id === expression.field);
  if (!fieldDef) {
    return (
      <div className={styles.ruleRow} role="status">
        <span>{t("unsupportedRule", { field: expression.field })}</span>
        {onRemove && (
          <CloseIconButton
            className={styles.removeBtn}
            aria-label={t("removeRule")}
            onClick={onRemove}
          />
        )}
      </div>
    );
  }
  const operators = fieldDef.operators;
  const operator = operators.includes(expression.operator)
    ? expression.operator
    : operators[0]!;
  const updateValue = (value: unknown) => onChange({ ...expression, value });

  return (
    <div className={styles.ruleRow}>
      <Select
        className={styles.ruleSelect}
        value={expression.field}
        aria-label={t("ruleField")}
        onChange={(e) => {
          const next = fields.find((field) => field.id === e.target.value);
          if (!next) return;
          onChange({
            type: "rule",
            field: next.id,
            operator: next.operators[0] ?? "eq",
            value: defaultValue(next.id),
          });
        }}
      >
        {fields.map((f) => (
          <option key={f.id} value={f.id}>
            {f.label}
          </option>
        ))}
      </Select>
      <Select
        className={styles.ruleSelect}
        value={operator}
        aria-label={t("ruleOperator")}
        onChange={(e) => {
          const nextOperator = e.target.value as typeof expression.operator;
          onChange({
            ...expression,
            operator: nextOperator,
            value:
              nextOperator === "in" && !Array.isArray(expression.value)
                ? [String(expression.value ?? "")]
                : expression.value,
          });
        }}
      >
        {operators.map((op) => (
          <option key={op} value={op}>
            {t(`operators.${op}`)}
          </option>
        ))}
      </Select>
      <RuleValueInput
        field={fieldDef.id}
        operator={operator}
        value={expression.value}
        label={t("ruleValue")}
        update={updateValue}
      />
      {onRemove && (
        <CloseIconButton
          className={styles.removeBtn}
          aria-label={t("removeRule")}
          onClick={onRemove}
        />
      )}
    </div>
  );
}

function defaultValue(field: string): unknown {
  if (
    ["favorite", "inLibrary", "physicalOwned", "onLoan", "signed"].includes(
      field,
    )
  )
    return true;
  if (field === "status") return "unread";
  if (field === "availability") return "accessible-digital";
  if (field === "rating" || field === "durationSeconds") return 0;
  if (field === "addedAt" || field === "releaseDate")
    return new Date().toISOString();
  return "";
}

function RuleValueInput({
  field,
  operator,
  value,
  label,
  update,
}: {
  field: string;
  operator: string;
  value: unknown;
  label: string;
  update: (value: unknown) => void;
}) {
  const { t } = useTranslation("shelves");
  const booleanFields = [
    "favorite",
    "inLibrary",
    "physicalOwned",
    "onLoan",
    "signed",
  ];
  if (booleanFields.includes(field)) {
    return (
      <Select
        className={styles.ruleValue}
        aria-label={label}
        value={String(value)}
        onChange={(event) => update(event.target.value === "true")}
      >
        <option value="true">{t("boolean.true")}</option>
        <option value="false">{t("boolean.false")}</option>
      </Select>
    );
  }
  if (field === "status" || field === "availability") {
    const options =
      field === "status"
        ? ["unread", "in_progress", "completed"]
        : [
            "accessible-digital",
            "accessible-digital-and-physical",
            "physical-only",
            "all",
          ];
    return (
      <Select
        className={styles.ruleValue}
        aria-label={label}
        value={String(value)}
        onChange={(event) => update(event.target.value)}
      >
        {options.map((option) => (
          <option key={option} value={option}>
            {t(`ruleValues.${option}`)}
          </option>
        ))}
      </Select>
    );
  }
  if (field === "rating" || field === "durationSeconds") {
    return (
      <Input
        className={styles.ruleValue}
        aria-label={label}
        type="number"
        step={field === "rating" ? "0.5" : "1"}
        min={0}
        value={typeof value === "number" ? String(value) : String(value ?? "0")}
        onChange={(event) => update(Number(event.target.value))}
      />
    );
  }
  if (
    (field === "addedAt" || field === "releaseDate") &&
    isRelativeDateValue(value)
  ) {
    return (
      <span className={styles.ruleValue}>
        <Input
          aria-label={label}
          type="number"
          min={0}
          max={36500}
          value={String(value.amount)}
          onChange={(event) =>
            update({ ...value, amount: Number(event.target.value) })
          }
        />
        <Select
          aria-label={t("relativeDateUnit")}
          value={value.unit}
          onChange={(event) => update({ ...value, unit: event.target.value })}
        >
          {["day", "week", "month", "year"].map((unit) => (
            <option key={unit} value={unit}>
              {t(`dateUnits.${unit}`)}
            </option>
          ))}
        </Select>
      </span>
    );
  }
  if (field === "addedAt" || field === "releaseDate") {
    return (
      <span className={styles.ruleValue}>
        <Input
          aria-label={label}
          type="date"
          value={String(value ?? "").slice(0, 10)}
          onChange={(event) => update(event.target.value)}
        />
        <Button
          type="button"
          onClick={() => update({ type: "relative", amount: 30, unit: "day" })}
        >
          {t("useRelativeDate")}
        </Button>
      </span>
    );
  }
  const isList =
    operator === "in" ||
    ((field === "genre" || field === "tag" || field === "format") &&
      Array.isArray(value));
  return (
    <Input
      className={styles.ruleValue}
      aria-label={label}
      value={
        isList && Array.isArray(value) ? value.join(", ") : String(value ?? "")
      }
      onChange={(event) =>
        update(
          isList
            ? event.target.value
                .split(",")
                .map((item) => item.trim())
                .filter(Boolean)
            : event.target.value,
        )
      }
    />
  );
}
