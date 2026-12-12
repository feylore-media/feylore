import {
  Button as AriaButton,
  Menu as AriaMenu,
  MenuItem,
  MenuTrigger,
  Popover,
} from "react-aria-components";
import styles from "./overlays.module.css";

export function Menu({
  label,
  items,
  onAction,
}: {
  label: string;
  items: { id: string; label: string; isDisabled?: boolean }[];
  onAction?: (id: string) => void;
}) {
  return (
    <MenuTrigger>
      <AriaButton className={styles.menuTrigger}>{label}</AriaButton>
      <Popover className={styles.menuPopover}>
        <AriaMenu
          className={styles.menu}
          onAction={(key) => onAction?.(String(key))}
        >
          {items.map((item) => (
            <MenuItem
              key={item.id}
              id={item.id}
              isDisabled={item.isDisabled}
              className={styles.menuItem}
            >
              {item.label}
            </MenuItem>
          ))}
        </AriaMenu>
      </Popover>
    </MenuTrigger>
  );
}
