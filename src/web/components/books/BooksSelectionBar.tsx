import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { api } from "../../app/api";
import { Button } from "../primitives";
import { SelectionBar, SelectionBarCount } from "../ui/SelectionBar";
import { SHELF_BULK_ITEM_LIMIT } from "@shared/shelves";

interface Shelf {
  id: string;
  name: string;
}

interface BooksSelectionBarProps {
  bookIds: string[];
  onCancel: () => void;
  onDone: () => void;
}

export function BooksSelectionBar({
  bookIds,
  onCancel,
  onDone,
}: BooksSelectionBarProps) {
  const { t } = useTranslation("books");
  const [shelves, setShelves] = useState<Shelf[]>([]);
  const [loading, setLoading] = useState(true);
  const [adding, setAdding] = useState(false);

  useEffect(() => {
    void api<{ data: Shelf[] }>("/shelves?scope=books")
      .then((r) => setShelves(r.data))
      .finally(() => setLoading(false));
  }, []);

  async function addAll(shelfId: string) {
    if (bookIds.length > SHELF_BULK_ITEM_LIMIT) return;
    setAdding(true);
    try {
      await api(`/shelves/${shelfId}/items/bulk`, {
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
    } finally {
      setAdding(false);
    }
  }

  if (bookIds.length === 0) return null;

  return (
    <SelectionBar label={t("selectionBar")}>
      <SelectionBarCount>
        {t("selected", { count: bookIds.length })}
      </SelectionBarCount>
      {bookIds.length > SHELF_BULK_ITEM_LIMIT && (
        <span role="status">
          {t("bulkShelfLimit", { count: SHELF_BULK_ITEM_LIMIT })}
        </span>
      )}
      {!loading &&
        shelves.map((s) => (
          <Button
            key={s.id}
            type="button"
            disabled={adding || bookIds.length > SHELF_BULK_ITEM_LIMIT}
            onClick={() => addAll(s.id)}
          >
            {s.name}
          </Button>
        ))}
      <Button type="button" onClick={onCancel}>
        {t("cancel")}
      </Button>
    </SelectionBar>
  );
}
