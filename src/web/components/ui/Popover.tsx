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
  children,
  className = "",
}: {
  label: string;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <DialogTrigger>
      <AriaButton className={styles.popoverTrigger}>{label}</AriaButton>
      <AriaPopover className={`${styles.popover} ${className}`}>
        <OverlayArrow>
          <span className={styles.popoverArrow} />
        </OverlayArrow>
        <Dialog className={styles.popoverDialog}>{children}</Dialog>
      </AriaPopover>
    </DialogTrigger>
  );
}
