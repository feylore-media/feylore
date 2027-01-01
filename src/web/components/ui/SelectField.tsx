import {
  Button as AriaButton,
  Label,
  ListBox,
  ListBoxItem,
  Popover,
  Select as AriaSelect,
  SelectValue,
} from "react-aria-components";
import { Icon } from "../icons/Icon";
import { UiCollapseIcon } from "../icons/ui-icons";
import styles from "./overlays.module.css";

export interface SelectOption {
  id: string;
  label: string;
  isDisabled?: boolean;
}

/**
 * Shared React Aria Select with floating popover listbox, Solar chevron,
 * and Motion Registry transitions.
 */
export function SelectField({
  label,
  options,
  selectedKey,
  onSelectionChange,
  placeholder = "Select…",
  isDisabled = false,
  className = "",
  "aria-label": ariaLabel,
}: {
  label?: string;
  options: readonly SelectOption[];
  selectedKey?: string | null;
  onSelectionChange?: (key: string) => void;
  placeholder?: string;
  isDisabled?: boolean;
  className?: string;
  "aria-label"?: string;
}) {
  return (
    <AriaSelect
      selectedKey={selectedKey ?? null}
      onSelectionChange={(key) => {
        if (key !== null) onSelectionChange?.(String(key));
      }}
      isDisabled={isDisabled}
      placeholder={placeholder}
      aria-label={!label ? ariaLabel : undefined}
      className={`${styles.selectRoot} ${className}`.trim()}
    >
      {label ? <Label className={styles.selectLabel}>{label}</Label> : null}
      <AriaButton className={styles.selectTrigger}>
        <SelectValue className={styles.selectValue} />
        <Icon icon={UiCollapseIcon} size="sm" />
      </AriaButton>
      <Popover className={styles.menuPopover}>
        <ListBox className={styles.menu} items={options}>
          {(item) => (
            <ListBoxItem
              id={item.id}
              isDisabled={item.isDisabled}
              className={styles.menuItem}
            >
              {item.label}
            </ListBoxItem>
          )}
        </ListBox>
      </Popover>
    </AriaSelect>
  );
}
