import { useEffect, useRef, useState, type ReactNode } from "react";
import styles from "./overlays.module.css";

export interface HoverCardProps {
  trigger: ReactNode;
  content: ReactNode;
  ariaLabel?: string;
  openDelayMs?: number;
  closeDelayMs?: number;
  onOpenChange?: (open: boolean) => void;
  className?: string;
}

/**
 * Accessible hover/focus card with keyboard Escape support and pointer-transit
 * debouncing. On touch viewports, links inside `trigger` navigate directly.
 */
export function HoverCard({
  trigger,
  content,
  ariaLabel,
  openDelayMs = 250,
  closeDelayMs = 150,
  onOpenChange,
  className = "",
}: HoverCardProps) {
  const [open, setOpen] = useState(false);
  const openTimer = useRef<number | null>(null);
  const closeTimer = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (openTimer.current) window.clearTimeout(openTimer.current);
      if (closeTimer.current) window.clearTimeout(closeTimer.current);
    };
  }, []);

  useEffect(() => {
    onOpenChange?.(open);
    if (!open) return;
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") setOpen(false);
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onOpenChange]);

  function scheduleOpen() {
    if (closeTimer.current) {
      window.clearTimeout(closeTimer.current);
      closeTimer.current = null;
    }
    if (open) return;
    openTimer.current = window.setTimeout(() => setOpen(true), openDelayMs);
  }

  function scheduleClose() {
    if (openTimer.current) {
      window.clearTimeout(openTimer.current);
      openTimer.current = null;
    }
    closeTimer.current = window.setTimeout(() => setOpen(false), closeDelayMs);
  }

  return (
    <span
      className={styles.hoverCardAnchor}
      onMouseEnter={scheduleOpen}
      onMouseLeave={scheduleClose}
      onFocus={scheduleOpen}
      onBlur={scheduleClose}
    >
      {trigger}
      {open && (
        <span
          role="dialog"
          aria-label={ariaLabel}
          className={`${styles.hoverCardPanel} ${className}`.trim()}
          onMouseEnter={() => {
            if (closeTimer.current) {
              window.clearTimeout(closeTimer.current);
              closeTimer.current = null;
            }
          }}
          onMouseLeave={scheduleClose}
        >
          {content}
        </span>
      )}
    </span>
  );
}
