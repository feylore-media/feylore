import {
  Tree,
  TreeItem,
  TreeItemContent,
  Button as AriaButton,
  Collection,
} from "react-aria-components";
import styles from "./advanced.module.css";

export interface CollectionTreeNode {
  id: string;
  label: string;
  children?: CollectionTreeNode[];
}

export function CollectionTree({
  "aria-label": ariaLabel,
  items,
  selectionMode = "single",
  selectedKeys,
  onSelectionChange,
  className = "",
}: {
  "aria-label": string;
  items: CollectionTreeNode[];
  selectionMode?: "none" | "single" | "multiple";
  selectedKeys?: Iterable<string>;
  onSelectionChange?: (keys: Set<string>) => void;
  className?: string;
}) {
  function renderItem(item: CollectionTreeNode) {
    return (
      <TreeItem id={item.id} textValue={item.label} className={styles.treeItem}>
        <TreeItemContent>
          {({ hasChildItems, isExpanded }) => (
            <div className={styles.treeRow}>
              {hasChildItems ? (
                <AriaButton
                  slot="chevron"
                  className={styles.treeChevron}
                  aria-label={isExpanded ? "Collapse" : "Expand"}
                >
                  {isExpanded ? "▾" : "▸"}
                </AriaButton>
              ) : (
                <span className={styles.treeChevronSpacer} aria-hidden="true" />
              )}
              <span>{item.label}</span>
            </div>
          )}
        </TreeItemContent>
        {item.children && item.children.length > 0 ? (
          <Collection items={item.children}>{renderItem}</Collection>
        ) : null}
      </TreeItem>
    );
  }

  return (
    <Tree
      aria-label={ariaLabel}
      className={`${styles.tree} ${className}`}
      items={items}
      selectionMode={selectionMode}
      selectedKeys={selectedKeys}
      onSelectionChange={(keys) => {
        if (!onSelectionChange) return;
        if (keys === "all") {
          const all = new Set<string>();
          const walk = (nodes: CollectionTreeNode[]) => {
            for (const node of nodes) {
              all.add(node.id);
              if (node.children?.length) walk(node.children);
            }
          };
          walk(items);
          onSelectionChange(all);
          return;
        }
        onSelectionChange(new Set([...keys].map(String)));
      }}
    >
      {renderItem}
    </Tree>
  );
}
