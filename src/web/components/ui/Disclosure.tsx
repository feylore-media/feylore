import {
  Disclosure as AriaDisclosure,
  DisclosurePanel,
  Button as AriaButton,
  Heading,
} from "react-aria-components";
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
          {title}
        </AriaButton>
      </Heading>
      <DisclosurePanel className={styles.disclosurePanel}>
        {children}
      </DisclosurePanel>
    </AriaDisclosure>
  );
}
