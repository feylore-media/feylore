import { defaultRangeExtractor, useVirtualizer } from "@tanstack/react-virtual";
import {
  useCallback,
  useEffect,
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
}: {
  items: readonly T[];
  renderItem: (item: T, index: number) => ReactNode;
  label: string;
  resetKey?: string;
  threshold?: number;
  minItemWidth?: number;
  gap?: number;
  estimateSize?: number;
}) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const [containerWidth, setContainerWidth] = useState(0);
  const [focusedRow, setFocusedRow] = useState<number | null>(null);
  const isVirtual = shouldVirtualizeCollection(items.length, threshold);
  const columns = Math.max(
    1,
    Math.floor((containerWidth + gap) / (minItemWidth + gap)),
  );
  const rowCount = Math.ceil(items.length / columns);
  const getScrollElement = useCallback(() => scrollRef.current, []);
  const rangeExtractor = useCallback(
    (range: Parameters<typeof defaultRangeExtractor>[0]) => {
      const indexes = defaultRangeExtractor(range);
      if (focusedRow == null || indexes.includes(focusedRow)) return indexes;
      return [...indexes, focusedRow].sort((a, b) => a - b);
    },
    [focusedRow],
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
  }, []);

  useEffect(() => {
    if (resetKey === undefined) return;
    scrollRef.current?.scrollTo({ top: 0 });
    setFocusedRow(null);
  }, [resetKey]);

  if (!isVirtual) {
    return (
      <div className={styles.grid} aria-label={label} role="list">
        {items.map((item, index) => (
          <div role="listitem" key={index}>
            {renderItem(item, index)}
          </div>
        ))}
      </div>
    );
  }

  const onFocusCapture = (event: React.FocusEvent<HTMLDivElement>) => {
    const row = (event.target as HTMLElement).closest<HTMLElement>(
      "[data-virtual-index]",
    );
    if (row) setFocusedRow(Number(row.dataset.virtualIndex));
  };
  const onBlurCapture = (event: React.FocusEvent<HTMLDivElement>) => {
    if (!event.currentTarget.contains(event.relatedTarget as Node | null))
      setFocusedRow(null);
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
                <div role="listitem" key={startIndex + offset}>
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
