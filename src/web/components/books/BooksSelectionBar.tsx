import { ShelfSelectionBar } from "../shelves/ShelfSelectionBar";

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
  return (
    <ShelfSelectionBar
      scope="books"
      subjectType="book"
      selectedIds={bookIds}
      currentPageIds={currentPageBookIds}
      onSelectPage={onSelectPage}
      onClearSelection={onClearSelection}
      onCancel={onCancel}
      onDone={onDone}
    />
  );
}
