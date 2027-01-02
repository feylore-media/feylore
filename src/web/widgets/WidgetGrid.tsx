import { useEffect, useMemo, useRef } from "react";
import {
  Responsive,
  useContainerWidth,
  verticalCompactor,
  type Layout,
  type ResponsiveLayouts,
} from "react-grid-layout";
import "react-grid-layout/css/styles.css";
import {
  fromResponsiveRglLayouts,
  getHomeBreakpoint,
  getHomeBreakpointItems,
  HOME_BREAKPOINTS,
  HOME_COLS,
  type LayoutBreakpoint,
  type SurfaceGridLayout,
} from "./layout";
import styles from "./widget-grid.module.css";

const DRAG_HANDLE_ATTR = "data-widget-drag-handle";

export function WidgetGrid<TLayout extends SurfaceGridLayout>({
  items,
  editing,
  onLayoutChange,
  children,
  rowHeight = 48,
}: {
  items: TLayout;
  editing: boolean;
  onLayoutChange?: (layout: TLayout) => void;
  children: React.ReactNode;
  rowHeight?: number;
}) {
  const { width, containerRef, mounted } = useContainerWidth({
    measureBeforeMount: true,
  });
  const layouts = useMemo(
    () =>
      Object.fromEntries(
        (Object.keys(HOME_COLS) as LayoutBreakpoint[]).map((breakpoint) => [
          breakpoint,
          getHomeBreakpointItems(items, breakpoint).map((item) => ({
            i: item.id,
            x: item.x,
            y: item.y,
            w: item.w,
            h: item.h,
            minW: item.minW,
            minH: item.minH,
            maxW: item.maxW,
            maxH: item.maxH,
          })),
        ]),
      ) as ResponsiveLayouts<LayoutBreakpoint>,
    [items],
  );
  const breakpointRef = useRef<LayoutBreakpoint>("lg");
  breakpointRef.current = getHomeBreakpoint(width);
  const latestLayouts = useRef(layouts);

  useEffect(() => {
    latestLayouts.current = layouts;
  }, [layouts]);

  const recordLayout = (next: Layout) => {
    if (!editing || !onLayoutChange) return;
    const responsive = {
      ...latestLayouts.current,
      [breakpointRef.current]: next,
    };
    latestLayouts.current = responsive;
    onLayoutChange(fromResponsiveRglLayouts(responsive, items));
  };

  return (
    <div ref={containerRef} className={styles.gridRoot}>
      {mounted ? (
        <Responsive
          width={width}
          breakpoints={HOME_BREAKPOINTS}
          cols={HOME_COLS}
          layouts={layouts}
          rowHeight={rowHeight}
          margin={[16, 16]}
          containerPadding={[0, 0]}
          dragConfig={{
            enabled: editing,
            handle: `.${styles.dragHandle}`,
            // Exclude the drag handle itself from button cancellation.
            cancel: `a,button:not([${DRAG_HANDLE_ATTR}]),input,textarea,select,[data-no-drag]`,
          }}
          resizeConfig={{ enabled: editing }}
          compactor={verticalCompactor}
          onBreakpointChange={(breakpoint) => {
            breakpointRef.current = breakpoint as LayoutBreakpoint;
          }}
          onLayoutChange={(_layout, allLayouts) => {
            latestLayouts.current =
              allLayouts as ResponsiveLayouts<LayoutBreakpoint>;
          }}
          onDragStop={(next) => recordLayout(next)}
          onResizeStop={(next) => recordLayout(next)}
        >
          {children}
        </Responsive>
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
      â‹®â‹®
    </button>
  );
}
