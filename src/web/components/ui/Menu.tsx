import type { Icon as SolarIconComponent } from "@solar-icons/react/lib/types";
import { Fragment } from "react";
import {
  Button as AriaButton,
  Menu as AriaMenu,
  MenuItem,
  MenuTrigger,
  Popover,
  Separator,
} from "react-aria-components";
import { Icon } from "../icons/Icon";
import { UiMenuDotsIcon } from "../icons/ui-icons";
import styles from "./overlays.module.css";

export interface MenuItemOption {
  id: string;
  label: string;
  icon?: SolarIconComponent;
  tone?: "default" | "danger";
  separatorBefore?: boolean;
  isDisabled?: boolean;
}

export function Menu({
  label,
  items,
  onAction,
  variant = "default",
  icon,
  size = "md",
}: {
  label: string;
  items: MenuItemOption[];
  onAction?: (id: string) => void;
  variant?: "default" | "subtle" | "icon";
  icon?: SolarIconComponent;
  size?: "sm" | "md";
}) {
  const isIconOnly = variant === "icon";
  const triggerClass = [
    styles.menuTrigger,
    variant === "subtle" ? styles.menuTriggerSubtle : "",
    isIconOnly ? styles.menuTriggerIcon : "",
    size === "sm" ? styles.menuTriggerSm : "",
  ]
    .filter(Boolean)
    .join(" ");

  return (
    <MenuTrigger>
      <AriaButton
        className={triggerClass}
        aria-label={isIconOnly ? label : undefined}
      >
        {isIconOnly ? (
          <Icon icon={icon ?? UiMenuDotsIcon} size="sm" />
        ) : (
          <>
            {icon ? <Icon icon={icon} size="sm" /> : null}
            <span>{label}</span>
          </>
        )}
      </AriaButton>
      <Popover className={styles.menuPopover}>
        <AriaMenu
          className={styles.menu}
          onAction={(key) => onAction?.(String(key))}
        >
          {items.map((item) => (
            <Fragment key={item.id}>
              {item.separatorBefore ? (
                <Separator className={styles.menuSeparator} />
              ) : null}
              <MenuItem
                id={item.id}
                isDisabled={item.isDisabled}
                className={`${styles.menuItem} ${
                  item.tone === "danger" ? styles.menuItemDanger : ""
                }`}
              >
                {item.icon ? <Icon icon={item.icon} size="sm" /> : null}
                <span>{item.label}</span>
              </MenuItem>
            </Fragment>
          ))}
        </AriaMenu>
      </Popover>
    </MenuTrigger>
  );
}
