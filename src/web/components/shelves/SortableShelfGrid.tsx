import { useEffect, useMemo, useState } from "react";
import {
  DndContext,
  PointerSensor,
  closestCenter,
  useSensor,
  useSensors,
  type DragEndEvent,
} from "@dnd-kit/core";
import {
  SortableContext,
  arrayMove,
  rectSortingStrategy,
  verticalListSortingStrategy,
  useSortable,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { useTranslation } from "react-i18next";
import type { ResolvedShelfItem } from "@shared/shelves";
import type { ShelfWorkSummary } from "@shared/shelves";
import { Link } from "react-router";
import { api } from "../../app/api";
import { Button, Checkbox } from "../primitives";
import { BookCover } from "../books/BookCover";
import { MovieCover } from "../movies/MovieCover";
import { bookPath, moviePath } from "../../routes/paths";
import { audiobookPath, albumPath } from "../../routes/paths";
import { AudiobookCover } from "../audiobooks/AudiobookCover";
import { AlbumCover } from "../music/AlbumCover";
import bookStyles from "../books/books.module.css";
import styles from "./shelves.module.css";
import { DragHandleIcon } from "../icons/UiIconButtons";

interface SortableShelfGridProps {
  shelfId: string;
  items: ResolvedShelfItem[];
  canEdit: boolean;
  onChanged: () => void;
  layout?: "grid" | "list";
  selectedIds?: ReadonlySet<string>;
  onToggleSelection?: (item: ResolvedShelfItem) => void;
}

function SortableShelfItem({
  item,
  canEdit,
  onRemove,
  onMoveUp,
  onMoveDown,
  isFirst,
  isLast,
  layout,
  selected,
  onToggleSelection,
}: {
  item: ResolvedShelfItem;
  canEdit: boolean;
  onRemove: () => void;
  onMoveUp: () => void;
  onMoveDown: () => void;
  isFirst: boolean;
  isLast: boolean;
  layout: "grid" | "list";
  selected: boolean;
  onToggleSelection?: () => void;
}) {
  const { t } = useTranslation(["shelves", "books"]);
  const book = item.book;
  const movie =
    item.subjectType === "movie" &&
    item.work != null &&
    "directors" in item.work
      ? item.work
      : null;
  const summary = isShelfCardSummary(item.subjectType, item.work)
    ? item.work
    : null;
  const title = book?.title ?? movie?.title ?? summary?.title;
  const to = book
    ? bookPath(book.slug)
    : movie
      ? moviePath(movie.slug)
      : summary?.subjectType === "audiobook"
        ? audiobookPath(summary.slug!)
        : summary?.subjectType === "album"
          ? albumPath(summary.slug!)
          : summary?.href;
  const sortId = `${item.subjectType}:${item.subjectId}`;
  const canReorder = item.membershipSources.includes("manual");

  const {
    attributes,
    listeners,
    setNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({
    id: sortId,
    disabled: !canEdit || !canReorder || (!book && !movie && !summary),
  });

  const style = {
    transform: CSS.Transform.toString(transform),
    transition,
  };

  if (!book && !movie && !summary) return null;

  const progressPct = book
    ? (book.progress?.totalProgression ?? book.progress?.progression)
    : movie?.progress?.kind === "playback" &&
        movie.progress.durationSeconds != null &&
        movie.progress.durationSeconds > 0
      ? movie.progress.positionSeconds / movie.progress.durationSeconds
      : null;

  return (
    <div
      ref={setNodeRef}
      style={style}
      className={`${layout === "grid" ? styles.shelfItem : `${styles.shelfItemRow} ${canEdit ? styles.shelfItemRowEditable : ""}`} ${isDragging ? styles.sortableDragging : ""}`}
    >
      {onToggleSelection && (
        <Checkbox
          isSelected={selected}
          onChange={onToggleSelection}
          aria-label={t("shelves:selectItemNamed", { name: title })}
        >
          {t("shelves:selectItem", { defaultValue: "Select" })}
        </Checkbox>
      )}
      {canEdit && canReorder && (
        <button
          type="button"
          className={styles.dragHandle}
          aria-label={`Reorder ${title}`}
          {...listeners}
          {...attributes}
        >
          <DragHandleIcon />
        </button>
      )}
      <Link
        to={to!}
        className={
          layout === "grid" ? bookStyles.card : styles.shelfItemRowLink
        }
      >
        {book ? (
          <BookCover
            coverFileId={book.coverFileId}
            title={book.title}
            size={layout === "list" ? "small" : "default"}
          />
        ) : movie ? (
          <MovieCover
            coverFileId={movie!.coverFileId}
            title={movie!.title}
            size={layout === "list" ? "small" : "default"}
          />
        ) : summary?.subjectType === "audiobook" ? (
          <AudiobookCover
            coverFileId={summary.coverFileId ?? null}
            title={summary.title}
            size={layout === "list" ? "small" : "default"}
          />
        ) : summary?.subjectType === "album" ? (
          <AlbumCover
            coverFileId={summary?.coverFileId ?? null}
            title={summary?.title ?? title ?? ""}
            size={layout === "list" ? "small" : "default"}
          />
        ) : (
          <BookCover
            coverFileId={summary?.coverFileId ?? null}
            title={summary?.title ?? title ?? ""}
            size={layout === "list" ? "small" : "default"}
          />
        )}
        <div
          className={
            layout === "list" ? styles.shelfItemRowMetadata : undefined
          }
        >
          <div className={bookStyles.cardTitle}>{title}</div>
          {book && book.authors.length > 0 && (
            <div className={bookStyles.cardMeta}>{book.authors.join(", ")}</div>
          )}
          {movie?.releaseDate && (
            <div className={bookStyles.cardMeta}>{movie.releaseDate}</div>
          )}
          {summary?.creatorNames && summary.creatorNames.length > 0 && (
            <div className={bookStyles.cardMeta}>
              {summary.creatorNames.join(", ")}
            </div>
          )}
          {layout === "list" && item.membershipSources.length > 0 && (
            <div className={bookStyles.cardMeta}>
              {item.membershipSources
                .map((src) =>
                  t(`shelves:membershipSource.${src}`, { defaultValue: src }),
                )
                .join(" · ")}
            </div>
          )}
          {progressPct != null && progressPct > 0 && (
            <div className={bookStyles.progressBar} aria-hidden>
              <div
                className={bookStyles.progressFill}
                style={{ width: `${Math.round(progressPct * 100)}%` }}
              />
            </div>
          )}
        </div>
      </Link>
      {canEdit && (
        <div className={styles.shelfItemActions}>
          <Button type="button" onClick={onRemove}>
            {t("books:removeFromShelf")}
          </Button>
          <Button
            type="button"
            disabled={!canReorder || isFirst}
            onClick={onMoveUp}
          >
            {t("shelves:moveUp")}
          </Button>
          <Button
            type="button"
            disabled={!canReorder || isLast}
            onClick={onMoveDown}
          >
            {t("shelves:moveDown")}
          </Button>
        </div>
      )}
    </div>
  );
}

export function SortableShelfGrid({
  shelfId,
  items,
  canEdit,
  onChanged,
  layout = "grid",
  selectedIds,
  onToggleSelection,
}: SortableShelfGridProps) {
  const visibleItems = useMemo(
    () =>
      items.filter(
        (item) =>
          item.book ||
          (item.subjectType === "movie" && item.work) ||
          isShelfCardSummary(item.subjectType, item.work),
      ),
    [items],
  );
  const [localItems, setLocalItems] = useState(visibleItems);

  useEffect(() => {
    setLocalItems(visibleItems);
  }, [visibleItems]);

  const sortIds = localItems.map(
    (item) => `${item.subjectType}:${item.subjectId}`,
  );

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 8 } }),
  );

  async function persistOrder(nextItems: ResolvedShelfItem[]) {
    await api(`/shelves/${shelfId}/items/order`, {
      method: "PATCH",
      body: JSON.stringify({
        items: nextItems
          .filter((item) => item.membershipSources.includes("manual"))
          .map((item, index) => ({
            subjectType: item.subjectType,
            subjectId: item.subjectId,
            sortOrder: index,
          })),
      }),
    });
    onChanged();
  }

  async function removeItem(item: ResolvedShelfItem) {
    await api(`/shelves/${shelfId}/items`, {
      method: "DELETE",
      body: JSON.stringify({
        subjectType: item.subjectType,
        subjectId: item.subjectId,
      }),
    });
    onChanged();
  }

  function moveItem(index: number, direction: -1 | 1) {
    const target = index + direction;
    if (target < 0 || target >= localItems.length) return;
    const next = arrayMove(localItems, index, target);
    setLocalItems(next);
    void persistOrder(next);
  }

  function handleDragEnd(event: DragEndEvent) {
    const { active, over } = event;
    if (!over || active.id === over.id) return;
    const oldIndex = sortIds.indexOf(String(active.id));
    const newIndex = sortIds.indexOf(String(over.id));
    if (oldIndex < 0 || newIndex < 0) return;
    const next = arrayMove(localItems, oldIndex, newIndex);
    setLocalItems(next);
    void persistOrder(next);
  }

  const grid = (
    <div className={layout === "grid" ? bookStyles.grid : styles.shelfItemList}>
      {localItems.map((item, index) => (
        <SortableShelfItem
          key={`${item.subjectType}:${item.subjectId}`}
          item={item}
          canEdit={canEdit}
          selected={
            selectedIds?.has(`${item.subjectType}:${item.subjectId}`) ?? false
          }
          onToggleSelection={
            onToggleSelection ? () => onToggleSelection(item) : undefined
          }
          onRemove={() => void removeItem(item)}
          onMoveUp={() => moveItem(index, -1)}
          onMoveDown={() => moveItem(index, 1)}
          isFirst={index === 0}
          isLast={index === localItems.length - 1}
          layout={layout}
        />
      ))}
    </div>
  );

  if (!canEdit) {
    return grid;
  }

  return (
    <DndContext
      sensors={sensors}
      collisionDetection={closestCenter}
      onDragEnd={handleDragEnd}
    >
      <SortableContext
        items={sortIds}
        strategy={
          layout === "grid" ? rectSortingStrategy : verticalListSortingStrategy
        }
      >
        {grid}
      </SortableContext>
    </DndContext>
  );
}

function isShelfCardSummary(
  subjectType: string,
  work: ResolvedShelfItem["work"],
): work is ShelfWorkSummary {
  return (
    work != null &&
    "subjectType" in work &&
    work.subjectType === subjectType &&
    (typeof work.href === "string" ||
      (typeof work.slug === "string" &&
        (subjectType === "audiobook" || subjectType === "album")))
  );
}
