import { createContext, useContext, useState } from "react";
import {
  Tab as AriaTab,
  TabList as AriaTabList,
  TabPanel as AriaTabPanel,
  Tabs as AriaTabs,
  type Key,
} from "react-aria-components";
import { SlidingBubbleGroup } from "../../motion/SlidingBubble";
import styles from "./tabs.module.css";

interface TabsVisualContextValue {
  variant: "segmented" | "underline";
  activeKey: string;
}

const TabsVisualContext = createContext<TabsVisualContextValue>({
  variant: "segmented",
  activeKey: "",
});

export interface TabsProps {
  selectedKey?: Key;
  defaultSelectedKey?: Key;
  onSelectionChange?: (key: Key) => void;
  isDisabled?: boolean;
  variant?: "segmented" | "underline";
  className?: string;
  children: React.ReactNode;
}

/** Shared accessible tabbed navigation built on React Aria Tabs with sliding highlight. */
export function Tabs({
  selectedKey,
  defaultSelectedKey,
  onSelectionChange,
  isDisabled,
  variant = "segmented",
  className = "",
  children,
}: TabsProps) {
  const [internalKey, setInternalKey] = useState<string>(
    defaultSelectedKey !== undefined ? String(defaultSelectedKey) : "",
  );
  const activeKey =
    selectedKey !== undefined ? String(selectedKey) : internalKey;

  const handleSelectionChange = (key: Key) => {
    setInternalKey(String(key));
    onSelectionChange?.(key);
  };

  return (
    <TabsVisualContext.Provider value={{ variant, activeKey }}>
      <AriaTabs
        selectedKey={selectedKey}
        defaultSelectedKey={defaultSelectedKey}
        onSelectionChange={handleSelectionChange}
        isDisabled={isDisabled}
        data-variant={variant}
        className={`${styles.tabs} ${className}`}
      >
        {children}
      </AriaTabs>
    </TabsVisualContext.Provider>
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
  const { variant, activeKey } = useContext(TabsVisualContext);

  return (
    <SlidingBubbleGroup
      activeKey={activeKey}
      variant={variant === "underline" ? "underline" : "raised"}
      className={styles.tabListHost}
    >
      <AriaTabList
        aria-label={ariaLabel}
        className={`${styles.tabList} ${className}`}
      >
        {children}
      </AriaTabList>
    </SlidingBubbleGroup>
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
