import { useLayoutEffect, useRef, useState, type ReactNode } from "react";

interface BubbleRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/**
 * Animate UI-inspired sliding selection background built on native CSS transforms.
 * Measures the active descendant (`[data-active="true"]` or `[aria-selected="true"]`)
 * and glides one shared surface behind it without replacing React Aria semantics.
 */
export function SlidingBubbleGroup({
  activeKey,
  variant = "tonal",
  className = "",
  indicatorClassName = "",
  children,
}: {
  activeKey: string;
  variant?: "tonal" | "raised" | "underline";
  className?: string;
  indicatorClassName?: string;
  children: ReactNode;
}) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [rect, setRect] = useState<BubbleRect | null>(null);

  useLayoutEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const measure = () => {
      const target = container.querySelector<HTMLElement>(
        '[data-active="true"], [aria-selected="true"], [aria-checked="true"], [aria-current="page"]',
      );
      if (!target) {
        setRect(null);
        return;
      }
      const cBox = container.getBoundingClientRect();
      const tBox = target.getBoundingClientRect();
      const next: BubbleRect =
        variant === "underline"
          ? {
              x: tBox.left - cBox.left + container.scrollLeft,
              y: tBox.bottom - cBox.top - 2,
              width: tBox.width,
              height: 2,
            }
          : {
              x: tBox.left - cBox.left + container.scrollLeft,
              y: tBox.top - cBox.top + container.scrollTop,
              width: tBox.width,
              height: tBox.height,
            };
      setRect(next);
    };

    measure();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(measure);
    ro.observe(container);
    return () => ro.disconnect();
  }, [activeKey, variant]);

  return (
    <div
      ref={containerRef}
      className={`feyloreBubbleContainer ${className}`.trim()}
    >
      {rect ? (
        <span
          aria-hidden="true"
          className={`feyloreBubbleIndicator ${indicatorClassName}`.trim()}
          data-variant={variant}
          style={{
            transform: `translate3d(${rect.x}px, ${rect.y}px, 0)`,
            width: `${rect.width}px`,
            height: `${rect.height}px`,
          }}
        />
      ) : null}
      {children}
    </div>
  );
}
