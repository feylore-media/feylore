import type { ReactNode } from "react";
import { Disclosure } from "../../ui";
import styles from "./metadata-edit.module.css";

interface MetadataEditCollapsibleSectionProps {
  title: string;
  defaultOpen?: boolean;
  children: ReactNode;
}

export function MetadataEditCollapsibleSection({
  title,
  defaultOpen = true,
  children,
}: MetadataEditCollapsibleSectionProps) {
  return (
    <Disclosure
      title={title}
      defaultExpanded={defaultOpen}
      className={styles.editCollapsible}
    >
      <div className={styles.editCollapsibleBody}>{children}</div>
    </Disclosure>
  );
}
