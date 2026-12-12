import { useMemo } from "react";
import GridLayout, {
  useContainerWidth,
  verticalCompactor,
  type Layout,
} from "react-grid-layout";
import "react-grid-layout/css/styles.css";
import {
  fromRglLayout,
  HOME_COLS,
  toRglLayout,
  type FeyloreLayoutItem,
} from "./layout";
import styles from "./widget-grid.module.css";

const DRAG_HANDLE_ATTR = "data-widget-drag-handle";

export function WidgetGrid({
  items,
  editing,
  onItemsChange,
  children,
  rowHeight = 48,
}: {
  items: FeyloreLayoutItem[];
  editing: boolean;
  onItemsChange?: (items: FeyloreLayoutItem[]) => void;
  children: React.ReactNode;
  rowHeight?: number;
}) {
  const { width, containerRef, mounted } = useContainerWidth();
  const layout = useMemo(() => toRglLayout(items), [items]);
  const cols =
    width >= 1200
      ? HOME_COLS.lg
      : width >= 996
        ? HOME_COLS.md
        : width >= 768
          ? HOME_COLS.sm
          : width >= 480
            ? HOME_COLS.xs
            : HOME_COLS.xxs;

  const commitLayout = (next: Layout) => {
    if (!editing || !onItemsChange) return;
    onItemsChange(fromRglLayout(next, items));
  };

  return (
    <div ref={containerRef} className={styles.gridRoot}>
      {mounted ? (
        <GridLayout
          width={width}
          layout={layout}
          gridConfig={{
            cols,
            rowHeight,
            margin: [16, 16],
            containerPadding: [0, 0],
          }}
          dragConfig={{
            enabled: editing,
            handle: `.${styles.dragHandle}`,
            // Exclude the drag handle itself from button cancellation.
            cancel: `a,button:not([${DRAG_HANDLE_ATTR}]),input,textarea,select,[data-no-drag]`,
          }}
          resizeConfig={{ enabled: editing }}
          compactor={verticalCompactor}
          onDragStop={(next) => commitLayout(next)}
          onResizeStop={(next) => commitLayout(next)}
        >
          {children}
        </GridLayout>
      ) : null}
    </div>
  );
}

export function WidgetDragHandle({ visible }: { visible: boolean }) {
  if (!visible) return null;
  return (
    <button
      type="button"
      className={styles.dragHandle}
      aria-label="Move widget"
      data-widget-drag-handle=""
    >
      ⋮⋮
    </button>
  );
}
