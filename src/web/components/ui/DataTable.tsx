import type { ReactNode } from "react";
import {
  Cell,
  Column,
  Row,
  Table,
  TableBody,
  TableHeader,
  type SortDescriptor,
} from "react-aria-components";
import styles from "./data-table.module.css";

export interface DataTableColumn<T> {
  id: string;
  name: string;
  isRowHeader?: boolean;
  allowsSorting?: boolean;
  render: (row: T) => ReactNode;
}

export function DataTable<T extends { id: string }>({
  "aria-label": ariaLabel,
  columns,
  rows,
  sortDescriptor,
  onSortChange,
  selectionMode = "none",
  selectedKeys,
  onSelectionChange,
  density = "comfortable",
  emptyLabel = "No rows",
  className = "",
}: {
  "aria-label": string;
  columns: DataTableColumn<T>[];
  rows: T[];
  sortDescriptor?: SortDescriptor;
  onSortChange?: (descriptor: SortDescriptor) => void;
  selectionMode?: "none" | "single" | "multiple";
  selectedKeys?: "all" | Iterable<string>;
  onSelectionChange?: (keys: "all" | Set<string>) => void;
  density?: "comfortable" | "compact";
  emptyLabel?: string;
  className?: string;
}) {
  return (
    <div
      className={`${styles.wrap} ${className}`}
      data-density={density}
    >
      <Table
        aria-label={ariaLabel}
        className={styles.table}
        selectionMode={selectionMode}
        selectedKeys={selectedKeys}
        onSelectionChange={(keys) => {
          if (!onSelectionChange) return;
          if (keys === "all") onSelectionChange("all");
          else onSelectionChange(new Set([...keys].map(String)));
        }}
        sortDescriptor={sortDescriptor}
        onSortChange={onSortChange}
      >
        <TableHeader columns={columns} className={styles.header}>
          {(column) => (
            <Column
              id={column.id}
              isRowHeader={column.isRowHeader}
              allowsSorting={
                column.allowsSorting ?? Boolean(onSortChange)
              }
              className={styles.column}
            >
              {column.name}
            </Column>
          )}
        </TableHeader>
        <TableBody
          items={rows}
          className={styles.body}
          renderEmptyState={() => (
            <div className={styles.empty}>{emptyLabel}</div>
          )}
        >
          {(row) => (
            <Row id={row.id} columns={columns} className={styles.row}>
              {(column) => (
                <Cell className={styles.cell}>{column.render(row)}</Cell>
              )}
            </Row>
          )}
        </TableBody>
      </Table>
    </div>
  );
}
