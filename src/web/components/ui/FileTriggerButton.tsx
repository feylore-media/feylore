import { FileTrigger } from "react-aria-components";
import { Button } from "../primitives";
import { Icon } from "../icons/Icon";
import { UiAddIcon } from "../icons/ui-icons";
import styles from "./forms.module.css";

export interface FileTriggerButtonProps {
  label: string;
  acceptedFileTypes?: string[];
  allowsMultiple?: boolean;
  onSelect: (files: FileList | null) => void;
  isDisabled?: boolean;
  variant?: "default" | "primary";
  selectedText?: string;
  id?: string;
  className?: string;
}

/**
 * Shared accessible file-picker trigger built on React Aria FileTrigger and Feylore Button.
 */
export function FileTriggerButton({
  label,
  acceptedFileTypes,
  allowsMultiple = false,
  onSelect,
  isDisabled = false,
  variant = "default",
  selectedText,
  id,
  className = "",
}: FileTriggerButtonProps) {
  return (
    <div className={`${styles.fileTriggerRow} ${className}`}>
      <FileTrigger
        acceptedFileTypes={acceptedFileTypes}
        allowsMultiple={allowsMultiple}
        onSelect={onSelect}
      >
        <Button
          id={id}
          type="button"
          variant={variant}
          isDisabled={isDisabled}
          className={styles.fileTriggerButton}
        >
          <Icon icon={UiAddIcon} size="sm" />
          <span>{label}</span>
        </Button>
      </FileTrigger>
      {selectedText ? (
        <span className={styles.fileSelectedText}>{selectedText}</span>
      ) : null}
    </div>
  );
}
