import {
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from "react";
import type { MotionProfile } from "./registry";

/**
 * Motion Primitives-inspired continuous discovery shelf.
 * Opt-in for discovery widgets (never task-oriented Continue or Library grids).
 * Automatically pauses on hover, focus, viewport exit, hidden tab, explicit user
 * pause control, or whenever the active MotionProfile is "reduced" or "off".
 */
export function ContinuousShelf({
  items,
  renderItem,
  motionProfile = "full",
  paused = false,
  speedSeconds = 40,
  ariaLabel,
  className = "",
}: {
  items: readonly { id: string }[];
  renderItem: (index: number) => ReactNode;
  motionProfile?: MotionProfile;
  paused?: boolean;
  speedSeconds?: number;
  ariaLabel: string;
  className?: string;
}) {
  const viewportRef = useRef<HTMLDivElement | null>(null);
  const [inView, setInView] = useState(true);
  const [tabVisible, setTabVisible] = useState(() =>
    typeof document === "undefined"
      ? true
      : document.visibilityState === "visible",
  );

  useEffect(() => {
    const onVisibility = () =>
      setTabVisible(document.visibilityState === "visible");
    document.addEventListener("visibilitychange", onVisibility);
    return () => document.removeEventListener("visibilitychange", onVisibility);
  }, []);

  useEffect(() => {
    const node = viewportRef.current;
    if (!node || typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver(
      (entries) => {
        setInView(entries.some((entry) => entry.isIntersecting));
      },
      { threshold: 0.05 },
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, []);

  const canAnimate = motionProfile === "full";
  const effectivePaused = !canAnimate || paused || !inView || !tabVisible;

  if (!canAnimate) {
    return (
      <div
        ref={viewportRef}
        aria-label={ariaLabel}
        className={className}
        style={{
          display: "flex",
          gap: "var(--space-4)",
          overflowX: "auto",
          paddingBottom: "var(--space-2)",
        }}
      >
        {items.map((item, index) => (
          <div key={item.id} style={{ flex: "0 0 auto" }}>
            {renderItem(index)}
          </div>
        ))}
      </div>
    );
  }

  return (
    <div
      ref={viewportRef}
      aria-label={ariaLabel}
      className={`feyloreContinuousViewport ${className}`.trim()}
    >
      <div
        className="feyloreContinuousTrack"
        data-paused={effectivePaused ? "true" : undefined}
        style={{ "--shelf-duration": `${speedSeconds}s` } as CSSProperties}
      >
        {items.map((item, index) => (
          <div key={item.id} style={{ flex: "0 0 auto" }}>
            {renderItem(index)}
          </div>
        ))}
        {/* Seamless loop copy is aria-hidden & inert so keyboard/SR visits each item once */}
        {items.map((item, index) => (
          <div
            key={`loop-${item.id}`}
            aria-hidden="true"
            inert
            style={{ flex: "0 0 auto" }}
          >
            {renderItem(index)}
          </div>
        ))}
      </div>
    </div>
  );
}
