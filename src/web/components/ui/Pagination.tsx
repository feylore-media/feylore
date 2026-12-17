import { useTranslation } from "react-i18next";
import { Button, Select } from "../primitives";
import { Icon } from "../icons/Icon";
import { UiBackIcon, UiForwardIcon } from "../icons/ui-icons";
import styles from "./pagination.module.css";

export interface PaginationProps {
  page: number;
  totalPages: number;
  totalItems?: number;
  pageSize?: number;
  onPageChange: (nextPage: number) => void;
  pageSizeOptions?: number[];
  onPageSizeChange?: (nextSize: number) => void;
  ariaLabel?: string;
  className?: string;
}

function buildPageNumbers(
  current: number,
  total: number,
): Array<number | "ellipsis"> {
  if (total <= 7) {
    return Array.from({ length: total }, (_, i) => i + 1);
  }
  const items: Array<number | "ellipsis"> = [1];
  const start = Math.max(2, current - 1);
  const end = Math.min(total - 1, current + 1);
  if (start > 2) items.push("ellipsis");
  for (let p = start; p <= end; p++) items.push(p);
  if (end < total - 1) items.push("ellipsis");
  items.push(total);
  return items;
}

export function Pagination({
  page,
  totalPages,
  totalItems,
  pageSize,
  onPageChange,
  pageSizeOptions,
  onPageSizeChange,
  ariaLabel,
  className = "",
}: PaginationProps) {
  const { t } = useTranslation("common");
  if (totalPages <= 1 && (!pageSizeOptions || !onPageSizeChange)) {
    return null;
  }

  const safeTotal = Math.max(1, totalPages);
  const safePage = Math.min(Math.max(1, page), safeTotal);
  const pages = buildPageNumbers(safePage, safeTotal);

  const rangeStart =
    totalItems && pageSize
      ? Math.min(totalItems, (safePage - 1) * pageSize + 1)
      : null;
  const rangeEnd =
    totalItems && pageSize ? Math.min(totalItems, safePage * pageSize) : null;

  return (
    <nav
      aria-label={
        ariaLabel ?? t("pagination.label", { defaultValue: "Pagination" })
      }
      className={`${styles.pagination} ${className}`}
    >
      <div className={styles.summary}>
        {totalItems !== undefined && rangeStart !== null && rangeEnd !== null
          ? t("pagination.showingRange", {
              defaultValue: "Showing {{start}}–{{end}} of {{total}}",
              start: rangeStart.toLocaleString(),
              end: rangeEnd.toLocaleString(),
              total: totalItems.toLocaleString(),
            })
          : t("pagination.pageOf", {
              defaultValue: "Page {{page}} of {{total}}",
              page: safePage,
              total: safeTotal,
            })}
      </div>

      <div className={styles.controls}>
        {pageSizeOptions && pageSize && onPageSizeChange && (
          <div className={styles.pageSizeWrap}>
            <span>{t("pagination.perPage", { defaultValue: "Per page" })}</span>
            <Select
              aria-label={t("pagination.perPage", {
                defaultValue: "Items per page",
              })}
              value={String(pageSize)}
              onChange={(e) => onPageSizeChange(Number(e.target.value))}
              className={styles.pageSizeSelect}
            >
              {pageSizeOptions.map((n) => (
                <option key={n} value={String(n)}>
                  {n}
                </option>
              ))}
            </Select>
          </div>
        )}

        {safeTotal > 1 && (
          <>
            <Button
              variant="default"
              className={styles.pageButton}
              isDisabled={safePage <= 1}
              onPress={() => onPageChange(safePage - 1)}
              aria-label={t("pagination.previous", {
                defaultValue: "Previous page",
              })}
            >
              <Icon icon={UiBackIcon} size="sm" />
              <span>{t("pagination.prevShort", { defaultValue: "Prev" })}</span>
            </Button>

            <div className={styles.pageList}>
              {pages.map((entry, idx) =>
                entry === "ellipsis" ? (
                  <span
                    key={`e-${idx}`}
                    className={styles.ellipsis}
                    aria-hidden="true"
                  >
                    …
                  </span>
                ) : (
                  <Button
                    key={entry}
                    variant="default"
                    className={`${styles.pageButton} ${
                      entry === safePage ? styles.pageButtonActive : ""
                    }`}
                    aria-current={entry === safePage ? "page" : undefined}
                    aria-label={t("pagination.goToPage", {
                      defaultValue: "Page {{page}}",
                      page: entry,
                    })}
                    onPress={() => {
                      if (entry !== safePage) onPageChange(entry);
                    }}
                  >
                    {entry}
                  </Button>
                ),
              )}
            </div>

            <span className={styles.mobileIndicator}>
              {t("pagination.pageOf", {
                defaultValue: "Page {{page}} of {{total}}",
                page: safePage,
                total: safeTotal,
              })}
            </span>

            <Button
              variant="default"
              className={styles.pageButton}
              isDisabled={safePage >= safeTotal}
              onPress={() => onPageChange(safePage + 1)}
              aria-label={t("pagination.next", { defaultValue: "Next page" })}
            >
              <span>{t("pagination.nextShort", { defaultValue: "Next" })}</span>
              <Icon icon={UiForwardIcon} size="sm" />
            </Button>
          </>
        )}
      </div>
    </nav>
  );
}
