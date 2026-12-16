import {
  Tab as AriaTab,
  TabList as AriaTabList,
  TabPanel as AriaTabPanel,
  Tabs as AriaTabs,
  type Key,
} from "react-aria-components";
import styles from "./tabs.module.css";

export interface TabsProps {
  selectedKey?: Key;
  defaultSelectedKey?: Key;
  onSelectionChange?: (key: Key) => void;
  isDisabled?: boolean;
  className?: string;
  children: React.ReactNode;
}

/** Shared accessible tabbed navigation built on React Aria Tabs. */
export function Tabs({
  selectedKey,
  defaultSelectedKey,
  onSelectionChange,
  isDisabled,
  className = "",
  children,
}: TabsProps) {
  return (
    <AriaTabs
      selectedKey={selectedKey}
      defaultSelectedKey={defaultSelectedKey}
      onSelectionChange={onSelectionChange}
      isDisabled={isDisabled}
      className={`${styles.tabs} ${className}`}
    >
      {children}
    </AriaTabs>
  );
}

export function TabList({
  "aria-label": ariaLabel,
  className = "",
  children,
}: {
  "aria-label": string;
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <AriaTabList
      aria-label={ariaLabel}
      className={`${styles.tabList} ${className}`}
    >
      {children}
    </AriaTabList>
  );
}

export function Tab({
  id,
  isDisabled,
  className = "",
  children,
}: {
  id: Key;
  isDisabled?: boolean;
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <AriaTab
      id={id}
      isDisabled={isDisabled}
      className={`${styles.tab} ${className}`}
    >
      {children}
    </AriaTab>
  );
}

export function TabPanel({
  id,
  className = "",
  children,
}: {
  id: Key;
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <AriaTabPanel id={id} className={`${styles.tabPanel} ${className}`}>
      {children}
    </AriaTabPanel>
  );
}
