import { defaultRangeExtractor, useVirtualizer } from "@tanstack/react-virtual";
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from "react";
import styles from "./virtualized-list.module.css";
import { shouldVirtualizeCollection } from "./virtualization";

export interface VirtualListItemLayout {
  index: number;
  style?: CSSProperties;
  measureRef?: (element: HTMLElement | null) => void;
}

/** Virtualizes only long, already-paged collections; API pagination remains separate. */
export function VirtualizedList<T>({
  items,
  renderItem,
  label,
  className,
  ordered = false,
  resetKey,
  threshold = 100,
  estimateSize = 60,
}: {
  items: readonly T[];
  renderItem: (
    item: T,
    index: number,
    layout: VirtualListItemLayout,
  ) => ReactNode;
  label: string;
  className?: string;
  ordered?: boolean;
  resetKey?: string;
  threshold?: number;
  estimateSize?: number;
}) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const [focusedIndex, setFocusedIndex] = useState<number | null>(null);
  const virtual = shouldVirtualizeCollection(items.length, threshold);
  const getScrollElement = useCallback(() => scrollRef.current, []);
  const rangeExtractor = useCallback(
    (range: Parameters<typeof defaultRangeExtractor>[0]) => {
      const indexes = defaultRangeExtractor(range);
      if (
        focusedIndex == null ||
        focusedIndex >= range.count ||
        indexes.includes(focusedIndex)
      )
        return indexes;
      return [...indexes, focusedIndex].sort((a, b) => a - b);
    },
    [focusedIndex],
  );
  const virtualizer = useVirtualizer({
    count: virtual ? items.length : 0,
    getScrollElement,
    estimateSize: () => estimateSize,
    indexAttribute: "data-virtual-index",
    overscan: 8,
    rangeExtractor,
  });

  useEffect(() => {
    if (!resetKey) return;
    scrollRef.current?.scrollTo({ top: 0 });
    setFocusedIndex(null);
  }, [resetKey]);

  const List = ordered ? "ol" : "ul";
  const onFocusCapture = (event: React.FocusEvent<HTMLDivElement>) => {
    const row = (event.target as HTMLElement).closest<HTMLElement>(
      "[data-virtual-index]",
    );
    if (row) setFocusedIndex(Number(row.dataset.virtualIndex));
  };
  const onBlurCapture = (event: React.FocusEvent<HTMLDivElement>) => {
    if (!event.currentTarget.contains(event.relatedTarget as Node | null))
      setFocusedIndex(null);
  };

  if (!virtual) {
    return (
      <List className={`${styles.list} ${className ?? ""}`} aria-label={label}>
        {items.map((item, index) => renderItem(item, index, { index }))}
      </List>
    );
  }

  return (
    <div
      ref={scrollRef}
      className={styles.scroll}
      onFocusCapture={onFocusCapture}
      onBlurCapture={onBlurCapture}
      tabIndex={-1}
    >
      <List
        className={`${styles.virtualList} ${className ?? ""}`}
        aria-label={label}
        style={{ height: `${virtualizer.getTotalSize()}px` }}
      >
        {virtualizer.getVirtualItems().map((virtualItem) =>
          renderItem(items[virtualItem.index]!, virtualItem.index, {
            index: virtualItem.index,
            style: {
              position: "absolute",
              insetInline: 0,
              top: 0,
              transform: `translateY(${virtualItem.start}px)`,
            },
            measureRef: virtualizer.measureElement,
          }),
        )}
      </List>
    </div>
  );
}
