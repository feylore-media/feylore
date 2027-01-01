import {
  Disclosure as AriaDisclosure,
  DisclosurePanel,
  Button as AriaButton,
  Heading,
} from "react-aria-components";
import { Icon } from "../icons/Icon";
import { UiCollapseIcon } from "../icons/ui-icons";
import styles from "./advanced.module.css";

export function Disclosure({
  title,
  children,
  defaultExpanded = false,
  className = "",
}: {
  title: string;
  children: React.ReactNode;
  defaultExpanded?: boolean;
  className?: string;
}) {
  return (
    <AriaDisclosure
      defaultExpanded={defaultExpanded}
      className={`${styles.disclosure} ${className}`}
    >
      <Heading className={styles.disclosureHeading}>
        <AriaButton slot="trigger" className={styles.disclosureTrigger}>
          <span>{title}</span>
          <span className={styles.disclosureChevron} aria-hidden="true">
            <Icon icon={UiCollapseIcon} size="sm" />
          </span>
        </AriaButton>
      </Heading>
      <DisclosurePanel className={styles.disclosurePanel}>
        <div className={styles.disclosureInner}>{children}</div>
      </DisclosurePanel>
    </AriaDisclosure>
  );
}
