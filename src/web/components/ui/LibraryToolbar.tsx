import { Children, type ReactNode } from "react";
import { Button } from "../primitives";
import { Icon } from "../icons/Icon";
import {
  UiFilterIcon,
  UiGridViewIcon,
  UiListViewIcon,
  UiSettingsIcon,
} from "../icons/ui-icons";
import { SlidingBubbleGroup } from "../../motion/SlidingBubble";
import styles from "./library-toolbar.module.css";
import {
  Dialog,
  DialogBody,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "./Dialog";

export function LibraryToolbar({
  children,
  options,
  optionsLabel,
  doneLabel,
}: {
  children: ReactNode;
  options?: ReactNode;
  optionsLabel?: string;
  doneLabel?: string;
}) {
  const [search, ...controls] = Children.toArray(children);
  return (
    <div className={styles.toolbar}>
      {options && search}
      {options && (
        <>
          <div className={styles.desktopOptions}>{options}</div>
          <div className={styles.mobileOptions}>
            <Dialog>
              <DialogTrigger asChild>
                <Button aria-label={optionsLabel} title={optionsLabel}>
                  <Icon icon={UiSettingsIcon} aria-hidden />
                </Button>
              </DialogTrigger>
              <DialogContent>
                <DialogHeader>
                  <DialogTitle>{optionsLabel}</DialogTitle>
                </DialogHeader>
                <DialogBody>
                  <div className={styles.optionsDialog}>{options}</div>
                </DialogBody>
                <DialogFooter>
                  <DialogClose asChild>
                    <Button>{doneLabel}</Button>
                  </DialogClose>
                </DialogFooter>
              </DialogContent>
            </Dialog>
          </div>
        </>
      )}
      {options ? controls : children}
    </div>
  );
}

export function LibrarySearch({ children }: { children: ReactNode }) {
  return <div className={styles.search}>{children}</div>;
}

export function LibraryFilters({
  open,
  onOpenChange,
  label,
  description,
  clearLabel,
  doneLabel,
  activeCount,
  onClear,
  children,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  label: string;
  description: string;
  clearLabel: string;
  doneLabel: string;
  activeCount: number;
  onClear: () => void;
  children: ReactNode;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogTrigger asChild>
        <Button type="button" variant={activeCount > 0 ? "tonal" : "subtle"}>
          <Icon icon={UiFilterIcon} size="sm" />
          {label}
          {activeCount > 0 && ` (${activeCount})`}
        </Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{label}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        <DialogBody>
          <div className={styles.filters}>{children}</div>
        </DialogBody>
        <DialogFooter>
          <Button type="button" onClick={onClear}>
            {clearLabel}
          </Button>
          <DialogClose asChild>
            <Button type="button" variant="primary">
              {doneLabel}
            </Button>
          </DialogClose>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function LibraryLayoutControl({
  value,
  onChange,
  gridLabel,
  listLabel,
}: {
  value: "grid" | "list";
  onChange: (value: "grid" | "list") => void;
  gridLabel: string;
  listLabel: string;
}) {
  return (
    <SlidingBubbleGroup
      activeKey={value}
      variant="raised"
      className={styles.layout}
    >
      <div
        className={styles.layoutInner}
        role="group"
        aria-label={`${gridLabel} / ${listLabel}`}
      >
        <Button
          type="button"
          size="sm"
          variant="subtle"
          aria-label={gridLabel}
          aria-pressed={value === "grid"}
          data-active={value === "grid" ? "true" : undefined}
          onClick={() => onChange("grid")}
        >
          <Icon icon={UiGridViewIcon} size="sm" />
        </Button>
        <Button
          type="button"
          size="sm"
          variant="subtle"
          aria-label={listLabel}
          aria-pressed={value === "list"}
          data-active={value === "list" ? "true" : undefined}
          onClick={() => onChange("list")}
        >
          <Icon icon={UiListViewIcon} size="sm" />
        </Button>
      </div>
    </SlidingBubbleGroup>
  );
}
