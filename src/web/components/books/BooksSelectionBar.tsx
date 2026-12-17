import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { api } from "../../app/api";
import { Button, Select } from "../primitives";
import { SelectionBar, SelectionBarCount } from "../ui/SelectionBar";
import { SHELF_BULK_ITEM_LIMIT } from "@shared/shelves";

interface Shelf {
  id: string;
  name: string;
}

interface BooksSelectionBarProps {
  bookIds: string[];
  currentPageBookIds: string[];
  onSelectPage: () => void;
  onClearSelection: () => void;
  onCancel: () => void;
  onDone: () => void;
}

export function BooksSelectionBar({
  bookIds,
  currentPageBookIds,
  onSelectPage,
  onClearSelection,
  onCancel,
  onDone,
}: BooksSelectionBarProps) {
  const { t } = useTranslation("books");
  const [shelves, setShelves] = useState<Shelf[]>([]);
  const [selectedShelfId, setSelectedShelfId] = useState("");
  const [loading, setLoading] = useState(true);
  const [adding, setAdding] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    void api<{ data: Shelf[] }>("/shelves?scope=books")
      .then((r) => {
        setShelves(r.data);
        if (r.data.length > 0) setSelectedShelfId(r.data[0]!.id);
      })
      .catch(() => setShelves([]))
      .finally(() => setLoading(false));
  }, []);

  const currentPageSet = new Set(currentPageBookIds);
  const otherPageSelectedCount = bookIds.filter(
    (id) => !currentPageSet.has(id),
  ).length;
  const allCurrentPageSelected =
    currentPageBookIds.length > 0 &&
    currentPageBookIds.every((id) => bookIds.includes(id));

  async function addSelectedToShelf() {
    if (
      !selectedShelfId ||
      bookIds.length === 0 ||
      bookIds.length > SHELF_BULK_ITEM_LIMIT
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
          items: bookIds.map((subjectId) => ({
            subjectType: "book",
            subjectId,
          })),
        }),
      });
      onDone();
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : t("bulkShelfError", {
              defaultValue: "Failed to add selected books to shelf.",
            }),
      );
    } finally {
      setAdding(false);
    }
  }

  return (
    <SelectionBar label={t("selectionBar")}>
      <SelectionBarCount>
        {t("selected", { count: bookIds.length })}
        {otherPageSelectedCount > 0 && (
          <>
            {" · "}
            {t("selectedOtherPages", {
              defaultValue: "{{count}} on other pages",
              count: otherPageSelectedCount,
            })}
          </>
        )}
      </SelectionBarCount>

      {!allCurrentPageSelected && currentPageBookIds.length > 0 && (
        <Button type="button" onClick={onSelectPage}>
          {t("selectPage", { defaultValue: "Select page" })}
        </Button>
      )}
      {bookIds.length > 0 && (
        <Button type="button" onClick={onClearSelection}>
          {t("clearSelection", { defaultValue: "Clear" })}
        </Button>
      )}

      {bookIds.length > SHELF_BULK_ITEM_LIMIT && (
        <span role="status">
          {t("bulkShelfLimit", { count: SHELF_BULK_ITEM_LIMIT })}
        </span>
      )}

      {error && <span role="alert">{error}</span>}

      {!loading && shelves.length > 0 && bookIds.length > 0 && (
        <>
          <Select
            aria-label={t("chooseShelf", { defaultValue: "Choose shelf" })}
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
              bookIds.length > SHELF_BULK_ITEM_LIMIT
            }
            onClick={addSelectedToShelf}
          >
            {adding
              ? t("addingToShelf", { defaultValue: "Adding…" })
              : t("addToShelf", { defaultValue: "Add to Shelf" })}
          </Button>
        </>
      )}

      <Button type="button" onClick={onCancel}>
        {t("cancel")}
      </Button>
    </SelectionBar>
  );
}
