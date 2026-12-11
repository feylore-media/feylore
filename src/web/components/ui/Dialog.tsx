import {
  Button as AriaButton,
  Dialog as AriaDialog,
  Heading,
  Modal,
  ModalOverlay,
} from "react-aria-components";
import {
  Children,
  cloneElement,
  createContext,
  isValidElement,
  useCallback,
  useContext,
  useMemo,
  useState,
  type ReactElement,
  type ReactNode,
} from "react";
import { Icon } from "../icons/Icon";
import { UiCloseIcon } from "../icons/ui-icons";
import styles from "./dialog.module.css";

interface DialogContextValue {
  isOpen: boolean;
  setOpen: (open: boolean) => void;
}

const DialogContext = createContext<DialogContextValue | null>(null);

function useDialogContext() {
  const value = useContext(DialogContext);
  if (!value) {
    throw new Error("Dialog components must be used within <Dialog>");
  }
  return value;
}

/** Controlled dialog root — preserves open/onOpenChange contract. */
export function Dialog({
  open,
  defaultOpen,
  onOpenChange,
  children,
}: {
  open?: boolean;
  defaultOpen?: boolean;
  onOpenChange?: (open: boolean) => void;
  children: ReactNode;
}) {
  const isControlled = open !== undefined;
  const [uncontrolledOpen, setUncontrolledOpen] = useState(defaultOpen ?? false);
  const isOpen = isControlled ? Boolean(open) : uncontrolledOpen;

  const setOpen = useCallback(
    (next: boolean) => {
      if (!isControlled) setUncontrolledOpen(next);
      onOpenChange?.(next);
    },
    [isControlled, onOpenChange],
  );

  const value = useMemo(() => ({ isOpen, setOpen }), [isOpen, setOpen]);

  return (
    <DialogContext.Provider value={value}>{children}</DialogContext.Provider>
  );
}

export function DialogTrigger({
  asChild,
  children,
}: {
  asChild?: boolean;
  children: ReactNode;
}) {
  const { setOpen } = useDialogContext();

  if (asChild && isValidElement(children)) {
    const child = children as ReactElement<{
      onClick?: (event: React.MouseEvent) => void;
      onPress?: (event: unknown) => void;
    }>;
    return cloneElement(child, {
      onClick: (event: React.MouseEvent) => {
        child.props.onClick?.(event);
        setOpen(true);
      },
      onPress: (event: unknown) => {
        child.props.onPress?.(event);
        setOpen(true);
      },
    });
  }

  return (
    <AriaButton type="button" onPress={() => setOpen(true)}>
      {children}
    </AriaButton>
  );
}

export function DialogClose({
  asChild,
  children,
}: {
  asChild?: boolean;
  children?: ReactNode;
}) {
  const { setOpen } = useDialogContext();

  if (asChild && isValidElement(children)) {
    const child = Children.only(children) as ReactElement<{
      onClick?: (event: React.MouseEvent) => void;
      onPress?: (event: unknown) => void;
    }>;
    return cloneElement(child, {
      onClick: (event: React.MouseEvent) => {
        child.props.onClick?.(event);
        setOpen(false);
      },
      onPress: (event: unknown) => {
        child.props.onPress?.(event);
        setOpen(false);
      },
    });
  }

  return (
    <AriaButton
      type="button"
      className={styles.close}
      aria-label="Close"
      onPress={() => setOpen(false)}
    >
      {children ?? <Icon icon={UiCloseIcon} size="sm" />}
    </AriaButton>
  );
}

export function DialogContent({
  children,
  size = "default",
  "aria-label": ariaLabel,
  isDismissable = true,
}: {
  children: ReactNode;
  size?: "default" | "wide";
  "aria-label"?: string;
  isDismissable?: boolean;
}) {
  const { isOpen, setOpen } = useDialogContext();

  return (
    <ModalOverlay
      isOpen={isOpen}
      onOpenChange={setOpen}
      isDismissable={isDismissable}
      className={styles.overlay}
    >
      <Modal
        className={size === "wide" ? styles.contentWide : styles.content}
      >
        <AriaDialog className={styles.dialog} aria-label={ariaLabel}>
          {children}
        </AriaDialog>
      </Modal>
    </ModalOverlay>
  );
}

export function DialogHeader({
  children,
  icon,
}: {
  children: ReactNode;
  icon?: ReactNode;
}) {
  const { setOpen } = useDialogContext();
  return (
    <div className={styles.header}>
      <div className={styles.headerMain}>
        {icon ? (
          <span className={styles.headerIcon} aria-hidden>
            {icon}
          </span>
        ) : null}
        <div className={styles.headerText}>{children}</div>
      </div>
      <AriaButton
        type="button"
        className={styles.close}
        aria-label="Close"
        onPress={() => setOpen(false)}
      >
        <Icon icon={UiCloseIcon} size="sm" />
      </AriaButton>
    </div>
  );
}

export function DialogTitle({ children }: { children: ReactNode }) {
  return (
    <Heading slot="title" className={styles.title}>
      {children}
    </Heading>
  );
}

export function DialogDescription({ children }: { children: ReactNode }) {
  return <p className={styles.description}>{children}</p>;
}

export function DialogBody({ children }: { children: ReactNode }) {
  return <div className={styles.body}>{children}</div>;
}

export function DialogFooter({ children }: { children: ReactNode }) {
  return <div className={styles.footer}>{children}</div>;
}
