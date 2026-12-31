import type { ReactNode } from "react";
import {
  Dialog,
  DialogTrigger,
  OverlayArrow,
  Popover as AriaPopover,
  Button as AriaButton,
} from "react-aria-components";
import styles from "./overlays.module.css";

export function Popover({
  label,
  trigger,
  ariaLabel,
  children,
  className = "",
  triggerClassName = "",
  isOpen,
  onOpenChange,
}: {
  label?: string;
  trigger?: ReactNode;
  ariaLabel?: string;
  children: ReactNode;
  className?: string;
  triggerClassName?: string;
  isOpen?: boolean;
  onOpenChange?: (open: boolean) => void;
}) {
  return (
    <DialogTrigger isOpen={isOpen} onOpenChange={onOpenChange}>
      <AriaButton
        aria-label={ariaLabel}
        className={`${styles.popoverTrigger} ${triggerClassName}`.trim()}
      >
        {trigger ?? label}
      </AriaButton>
      <AriaPopover className={`${styles.popover} ${className}`.trim()}>
        <OverlayArrow>
          <span className={styles.popoverArrow} />
        </OverlayArrow>
        <Dialog className={styles.popoverDialog} aria-label={ariaLabel}>
          {children}
        </Dialog>
      </AriaPopover>
    </DialogTrigger>
  );
}
