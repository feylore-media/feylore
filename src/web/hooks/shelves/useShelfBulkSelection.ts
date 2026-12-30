import { useCallback, useState } from "react";

export function useShelfBulkSelection() {
  const [selectionMode, setSelectionMode] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(new Set());

  const toggleSelectionMode = useCallback(() => {
    setSelectionMode((m) => !m);
    setSelected(new Set());
  }, []);

  const toggleItem = useCallback((id: string) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);

  const selectPage = useCallback((ids: string[]) => {
    setSelected((prev) => {
      const next = new Set(prev);
      for (const id of ids) next.add(id);
      return next;
    });
  }, []);

  const clearSelection = useCallback(() => {
    setSelected(new Set());
  }, []);

  const cancel = useCallback(() => {
    setSelectionMode(false);
    setSelected(new Set());
  }, []);

  return {
    selectionMode,
    selected,
    selectedIds: [...selected],
    toggleSelectionMode,
    toggleItem,
    selectPage,
    clearSelection,
    cancel,
  };
}
