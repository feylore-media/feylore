import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { api } from "../../app/api";
import { Button, Select } from "../primitives";
import { SelectionBar, SelectionBarCount } from "../ui/SelectionBar";
import { SHELF_BULK_ITEM_LIMIT } from "@shared/shelves";
import type { ShelfScopeId } from "@shared/shelf-scopes";
import type { WorkSubjectType } from "@shared/subject";

interface ShelfOption {
  id: string;
  name: string;
}

export interface ShelfSelectionBarProps {
  scope: ShelfScopeId;
  subjectType: WorkSubjectType;
  selectedIds: string[];
  currentPageIds: string[];
  onSelectPage: () => void;
  onClearSelection: () => void;
  onCancel: () => void;
  onDone: () => void;
}

export function ShelfSelectionBar({
  scope,
  subjectType,
  selectedIds,
  currentPageIds,
  onSelectPage,
  onClearSelection,
  onCancel,
  onDone,
}: ShelfSelectionBarProps) {
  const { t } = useTranslation(["books", "shelves"]);
  const [shelves, setShelves] = useState<ShelfOption[]>([]);
  const [selectedShelfId, setSelectedShelfId] = useState("");
  const [loading, setLoading] = useState(true);
  const [adding, setAdding] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    void api<{ data: ShelfOption[] }>(`/shelves?scope=${scope}`)
      .then((r) => {
        setShelves(r.data);
        if (r.data.length > 0) setSelectedShelfId(r.data[0]!.id);
      })
      .catch(() => setShelves([]))
      .finally(() => setLoading(false));
  }, [scope]);

  const currentPageSet = new Set(currentPageIds);
  const otherPageSelectedCount = selectedIds.filter(
    (id) => !currentPageSet.has(id),
  ).length;
  const allCurrentPageSelected =
    currentPageIds.length > 0 &&
    currentPageIds.every((id) => selectedIds.includes(id));

  async function addSelectedToShelf() {
    if (
      !selectedShelfId ||
      selectedIds.length === 0 ||
      selectedIds.length > SHELF_BULK_ITEM_LIMIT
    ) {
      return;
    }
    setAdding(true);
    setError(null);
    try {
      await api(`/shelves/${selectedShelfId}/items/bulk`, {
        method: "POST",
        body: JSON.stringify({
          action: "add",
          items: selectedIds.map((subjectId) => ({
            subjectType,
            subjectId,
          })),
        }),
      });
      onDone();
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : t("books:bulkShelfError", {
              defaultValue: "Failed to add selected items to shelf.",
            }),
      );
    } finally {
      setAdding(false);
    }
  }

  return (
    <SelectionBar label={t("books:selectionBar")}>
      <SelectionBarCount>
        {t("books:selected", { count: selectedIds.length })}
        {otherPageSelectedCount > 0 && (
          <>
            {" · "}
            {t("books:selectedOtherPages", {
              defaultValue: "{{count}} on other pages",
              count: otherPageSelectedCount,
            })}
          </>
        )}
      </SelectionBarCount>

      {!allCurrentPageSelected && currentPageIds.length > 0 && (
        <Button type="button" onClick={onSelectPage}>
          {t("books:selectPage", { defaultValue: "Select page" })}
        </Button>
      )}
      {selectedIds.length > 0 && (
        <Button type="button" onClick={onClearSelection}>
          {t("books:clearSelection", { defaultValue: "Clear" })}
        </Button>
      )}

      {selectedIds.length > SHELF_BULK_ITEM_LIMIT && (
        <span role="status">
          {t("books:bulkShelfLimit", { count: SHELF_BULK_ITEM_LIMIT })}
        </span>
      )}

      {error && <span role="alert">{error}</span>}

      {!loading && shelves.length > 0 && selectedIds.length > 0 && (
        <>
          <Select
            aria-label={t("books:chooseShelf", {
              defaultValue: "Choose shelf",
            })}
            value={selectedShelfId}
            onChange={(e) => setSelectedShelfId(e.target.value)}
          >
            {shelves.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </Select>
          <Button
            type="button"
            variant="primary"
            disabled={
              adding ||
              !selectedShelfId ||
              selectedIds.length > SHELF_BULK_ITEM_LIMIT
            }
            onClick={addSelectedToShelf}
          >
            {adding
              ? t("books:addingToShelf", { defaultValue: "Adding…" })
              : t("books:addToShelf", { defaultValue: "Add to Shelf" })}
          </Button>
        </>
      )}

      <Button type="button" onClick={onCancel}>
        {t("books:cancel")}
      </Button>
    </SelectionBar>
  );
}
