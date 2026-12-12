import {
  OverlayArrow,
  Tooltip as AriaTooltip,
  TooltipTrigger,
} from "react-aria-components";
import styles from "./overlays.module.css";

export function Tooltip({
  content,
  children,
  delay = 400,
}: {
  content: React.ReactNode;
  children: React.ReactElement;
  delay?: number;
}) {
  return (
    <TooltipTrigger delay={delay}>
      {children}
      <AriaTooltip className={styles.tooltip}>
        <OverlayArrow>
          <span className={styles.tooltipArrow} />
        </OverlayArrow>
        {content}
      </AriaTooltip>
    </TooltipTrigger>
  );
}
