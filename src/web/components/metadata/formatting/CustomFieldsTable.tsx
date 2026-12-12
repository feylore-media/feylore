import { useTranslation } from "react-i18next";
import type { CustomFieldDefinitionDto } from "@shared/custom-metadata-fields";
import { Button } from "../../primitives";
import { DataTable, type DataTableColumn } from "../../ui/DataTable";
import fmtStyles from "./formatting.module.css";

export function CustomFieldsTable({
  fields,
  canWrite,
  onEdit,
  onDelete,
  onReorder,
}: {
  fields: CustomFieldDefinitionDto[];
  canWrite: boolean;
  onEdit: (field: CustomFieldDefinitionDto) => void;
  onDelete: (field: CustomFieldDefinitionDto) => void;
  onReorder: (orderedIds: string[]) => void;
}) {
  const { t } = useTranslation("admin");

  if (fields.length === 0) {
    return <p className={fmtStyles.emptyState}>{t("customFieldsEmpty")}</p>;
  }

  function move(index: number, direction: -1 | 1) {
    const next = [...fields];
    const target = index + direction;
    if (target < 0 || target >= next.length) return;
    const tmp = next[index]!;
    next[index] = next[target]!;
    next[target] = tmp;
    onReorder(next.map((f) => f.id));
  }

  const columns: DataTableColumn<CustomFieldDefinitionDto>[] = [
    {
      id: "field",
      name: t("customFieldsColField"),
      isRowHeader: true,
      render: (field) => field.displayName,
    },
    {
      id: "key",
      name: t("customFieldsColKey"),
      render: (field) => <code>{field.key}</code>,
    },
    {
      id: "type",
      name: t("customFieldsColType"),
      render: (field) => field.type,
    },
    {
      id: "order",
      name: t("customFieldsColOrder"),
      render: (field) => field.sortOrder + 1,
    },
  ];

  if (canWrite) {
    columns.push({
      id: "actions",
      name: t("customFieldsColActions"),
      allowsSorting: false,
      render: (field) => {
        const index = fields.findIndex((entry) => entry.id === field.id);
        return (
          <div className={fmtStyles.customFieldsActions}>
            <button
              type="button"
              className={fmtStyles.actionButton}
              disabled={index <= 0}
              onClick={() => move(index, -1)}
              aria-label={t("customFieldsMoveUp")}
            >
              ↑
            </button>
            <button
              type="button"
              className={fmtStyles.actionButton}
              disabled={index < 0 || index >= fields.length - 1}
              onClick={() => move(index, 1)}
              aria-label={t("customFieldsMoveDown")}
            >
              ↓
            </button>
            <Button type="button" onClick={() => onEdit(field)}>
              {t("formattingEdit")}
            </Button>
            <Button type="button" onClick={() => onDelete(field)}>
              {t("formattingDelete")}
            </Button>
          </div>
        );
      },
    });
  }

  return (
    <DataTable
      aria-label={t("customFieldsColField")}
      columns={columns}
      rows={fields}
      emptyLabel={t("customFieldsEmpty")}
      className={fmtStyles.customFieldsTableWrap}
    />
  );
}
