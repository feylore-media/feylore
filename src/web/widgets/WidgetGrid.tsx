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
            cancel: "a,button,input,textarea,select,[data-no-drag]",
          }}
          resizeConfig={{ enabled: editing }}
          compactor={verticalCompactor}
          onLayoutChange={(next: Layout) => {
            if (!editing || !onItemsChange) return;
            onItemsChange(fromRglLayout(next, items));
          }}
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
    >
      ⋮⋮
    </button>
  );
}
