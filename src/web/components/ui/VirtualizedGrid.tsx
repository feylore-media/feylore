import { defaultRangeExtractor, useVirtualizer } from "@tanstack/react-virtual";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import styles from "./virtualized-list.module.css";
import { shouldVirtualizeCollection } from "./virtualization";

/** Responsive, paged artwork grid. The API still owns collection bounds. */
export function VirtualizedGrid<T>({
  items,
  renderItem,
  label,
  resetKey,
  threshold = 100,
  minItemWidth = 136,
  gap = 16,
  estimateSize = 220,
  getItemKey = (_item, index) => index,
}: {
  items: readonly T[];
  renderItem: (item: T, index: number) => ReactNode;
  label: string;
  resetKey?: string;
  threshold?: number;
  minItemWidth?: number;
  gap?: number;
  estimateSize?: number;
  getItemKey?: (item: T, index: number) => string | number;
}) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const [containerWidth, setContainerWidth] = useState(0);
  const [focusedItem, setFocusedItem] = useState<{
    key: string | number;
    index: number;
    controlIndex: number;
    collection: readonly T[];
  } | null>(null);
  const focusedItemRef = useRef(focusedItem);
  focusedItemRef.current = focusedItem;
  const preserveFocus = useRef(false);
  const layoutCommit = useRef(false);
  const itemsRef = useRef(items);
  const getItemKeyRef = useRef(getItemKey);
  itemsRef.current = items;
  getItemKeyRef.current = getItemKey;
  const isVirtual = shouldVirtualizeCollection(items.length, threshold);
  const focusedIndex = focusedItem
    ? focusedItem.collection === items
      ? focusedItem.index
      : items.findIndex(
          (item, index) => getItemKey(item, index) === focusedItem.key,
        )
    : -1;
  const columns = Math.max(
    1,
    Math.floor((containerWidth + gap) / (minItemWidth + gap)),
  );
  const rowCount = Math.ceil(items.length / columns);
  const getScrollElement = useCallback(() => scrollRef.current, []);
  const rangeExtractor = useCallback(
    (range: Parameters<typeof defaultRangeExtractor>[0]) => {
      const indexes = defaultRangeExtractor(range);
      const focusedRow =
        focusedIndex >= 0 ? Math.floor(focusedIndex / columns) : null;
      if (
        focusedRow == null ||
        !focusedItem ||
        focusedRow >= range.count ||
        indexes.includes(focusedRow)
      )
        return indexes;
      return [...indexes, focusedRow].sort((a, b) => a - b);
    },
    [focusedItem, focusedIndex, columns],
  );
  const virtualizer = useVirtualizer({
    count: isVirtual ? rowCount : 0,
    getScrollElement,
    estimateSize: () => estimateSize,
    overscan: 3,
    rangeExtractor,
  });

  useEffect(() => {
    const element = scrollRef.current;
    if (!element) return;
    const update = () => setContainerWidth(element.clientWidth);
    update();
    const observer = new ResizeObserver(update);
    observer.observe(element);
    return () => observer.disconnect();
  }, [isVirtual]);

  useEffect(() => {
    if (resetKey === undefined) return;
    scrollRef.current?.scrollTo({ top: 0 });
    setFocusedItem(null);
    focusedItemRef.current = null;
  }, [resetKey]);

  useLayoutEffect(() => {
    if (!preserveFocus.current || !focusedItemRef.current) {
      layoutCommit.current = false;
      return;
    }
    preserveFocus.current = false;
    const focusedIndex = itemsRef.current.findIndex(
      (item, index) =>
        getItemKeyRef.current(item, index) === focusedItemRef.current?.key,
    );
    if (focusedIndex < 0) {
      focusedItemRef.current = null;
      setFocusedItem(null);
      layoutCommit.current = false;
      return;
    }
    focusedItemRef.current = {
      ...focusedItemRef.current,
      index: focusedIndex,
      collection: itemsRef.current,
    };
    setFocusedItem(focusedItemRef.current);
    const item = scrollRef.current?.querySelector<HTMLElement>(
      `[data-virtual-item-index="${focusedIndex}"]`,
    );
    const controls = item?.querySelectorAll<HTMLElement>(
      'a[href],button:not(:disabled),[tabindex]:not([tabindex="-1"])',
    );
    controls?.[focusedItemRef.current.controlIndex]?.focus();
    layoutCommit.current = false;
  }, [columns, items]);

  useLayoutEffect(() => {
    const gridElement = scrollRef.current;
    return () => {
      layoutCommit.current = true;
      preserveFocus.current =
        !!focusedItemRef.current &&
        !!gridElement?.contains(document.activeElement);
    };
  }, [columns, items]);

  if (!isVirtual) {
    return (
      <div className={styles.grid} aria-label={label} role="list">
        {items.map((item, index) => (
          <div role="listitem" key={getItemKey(item, index)}>
            {renderItem(item, index)}
          </div>
        ))}
      </div>
    );
  }

  const onFocusCapture = (event: React.FocusEvent<HTMLDivElement>) => {
    const item = (event.target as HTMLElement).closest<HTMLElement>(
      "[data-virtual-item-index]",
    );
    if (item) {
      const controls = item.querySelectorAll<HTMLElement>(
        'a[href],button:not(:disabled),[tabindex]:not([tabindex="-1"])',
      );
      const controlIndex = Array.from(controls).indexOf(
        event.target as HTMLElement,
      );
      const nextFocus = {
        key: getItemKey(
          items[Number(item.dataset.virtualItemIndex)]!,
          Number(item.dataset.virtualItemIndex),
        ),
        index: Number(item.dataset.virtualItemIndex),
        controlIndex: Math.max(0, controlIndex),
        collection: items,
      };
      focusedItemRef.current = nextFocus;
      setFocusedItem(nextFocus);
    }
  };
  const onBlurCapture = (event: React.FocusEvent<HTMLDivElement>) => {
    if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
      if (layoutCommit.current && event.relatedTarget == null) return;
      if (event.currentTarget.contains(event.target as Node))
        preserveFocus.current = false;
      focusedItemRef.current = null;
      setFocusedItem(null);
    }
  };

  return (
    <div
      ref={scrollRef}
      className={styles.scroll}
      role="list"
      aria-label={label}
      onFocusCapture={onFocusCapture}
      onBlurCapture={onBlurCapture}
      tabIndex={-1}
    >
      <div
        className={styles.virtualGrid}
        style={{ height: `${virtualizer.getTotalSize()}px` }}
      >
        {virtualizer.getVirtualItems().map((virtualRow) => {
          const startIndex = virtualRow.index * columns;
          const rowItems = items.slice(startIndex, startIndex + columns);
          return (
            <div
              key={virtualRow.key}
              ref={virtualizer.measureElement}
              data-index={virtualRow.index}
              data-virtual-index={virtualRow.index}
              role="group"
              className={styles.virtualGridRow}
              style={{
                position: "absolute",
                insetInline: 0,
                top: 0,
                transform: `translateY(${virtualRow.start}px)`,
                gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))`,
              }}
            >
              {rowItems.map((item, offset) => (
                <div
                  role="listitem"
                  key={getItemKey(item, startIndex + offset)}
                  data-virtual-item-index={startIndex + offset}
                >
                  {renderItem(item, startIndex + offset)}
                </div>
              ))}
            </div>
          );
        })}
      </div>
    </div>
  );
}
