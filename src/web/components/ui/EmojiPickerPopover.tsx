import { useState } from "react";
import {
  Button as AriaButton,
  Dialog,
  DialogTrigger,
  OverlayArrow,
  Popover as AriaPopover,
} from "react-aria-components";
import styles from "./overlays.module.css";

const CURATED_EMOJIS = [
  "👍",
  "❤️",
  "😂",
  "🎉",
  "🔥",
  "✨",
  "👀",
  "🙌",
  "📚",
  "🎧",
  "🎬",
  "🎵",
  "☕",
  "🌙",
  "⭐",
  "💡",
  "🤔",
  "😢",
  "😮",
  "🚀",
] as const;

export interface EmojiPickerPopoverProps {
  onSelect: (emoji: string) => void;
  label?: string;
  ariaLabel?: string;
  disabled?: boolean;
  className?: string;
}

/**
 * Accessible emoji picker popover built on React Aria `Popover` + `Dialog`.
 * Zero external runtime dependencies; keyboard navigable.
 */
export function EmojiPickerPopover({
  onSelect,
  label = "😀",
  ariaLabel = "Choose emoji",
  disabled = false,
  className = "",
}: EmojiPickerPopoverProps) {
  const [open, setOpen] = useState(false);

  return (
    <DialogTrigger isOpen={open} onOpenChange={setOpen}>
      <AriaButton
        isDisabled={disabled}
        aria-label={ariaLabel}
        className={`${styles.popoverTrigger} ${className}`.trim()}
      >
        {label}
      </AriaButton>
      <AriaPopover className={styles.popover}>
        <OverlayArrow>
          <span className={styles.popoverArrow} />
        </OverlayArrow>
        <Dialog className={styles.popoverDialog} aria-label={ariaLabel}>
          <div
            className={styles.emojiGrid}
            role="listbox"
            aria-label={ariaLabel}
          >
            {CURATED_EMOJIS.map((emoji) => (
              <button
                key={emoji}
                type="button"
                role="option"
                aria-selected={false}
                className={styles.emojiButton}
                onClick={() => {
                  onSelect(emoji);
                  setOpen(false);
                }}
              >
                {emoji}
              </button>
            ))}
          </div>
        </Dialog>
      </AriaPopover>
    </DialogTrigger>
  );
}
