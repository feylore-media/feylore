import {
  Button as AriaButton,
  Checkbox as AriaCheckbox,
  SearchField as AriaSearchField,
  Switch as AriaSwitch,
  Input as AriaInput,
  Label,
  type PressEvent,
} from "react-aria-components";
import { useEffect, useRef } from "react";
import { Link, type LinkProps } from "react-router";
import { Icon } from "./icons/Icon";
import { UiCloseIcon, UiSearchIcon } from "./icons/ui-icons";
import styles from "./primitives.module.css";
export { ProgressBar } from "./ui/ProgressBar";
export { SegmentedControl } from "./ui/SegmentedControl";

type NativeClick = React.MouseEventHandler<HTMLButtonElement>;

export type ButtonVariant =
  "default" | "primary" | "tonal" | "subtle" | "danger" | "dangerSubtle";

function buttonVariantClass(variant: ButtonVariant): string {
  switch (variant) {
    case "primary":
      return styles.buttonPrimary;
    case "tonal":
      return styles.buttonTonal;
    case "subtle":
      return styles.buttonSubtle;
    case "danger":
      return styles.buttonDanger;
    case "dangerSubtle":
      return styles.buttonDangerSubtle;
    default:
      return styles.button;
  }
}

export interface ButtonProps {
  variant?: ButtonVariant;
  size?: "sm" | "md" | "lg";
  iconOnly?: boolean;
  className?: string;
  style?: React.CSSProperties;
  title?: string;
  children?: React.ReactNode;
  onClick?: NativeClick;
  onPress?: (event: PressEvent) => void;
  isDisabled?: boolean;
  disabled?: boolean;
  isBusy?: boolean;
  type?: "button" | "submit" | "reset";
  id?: string;
  form?: string;
  name?: string;
  value?: string;
  autoFocus?: boolean;
  tabIndex?: number;
  "aria-label"?: string;
  "aria-labelledby"?: string;
  "aria-describedby"?: string;
  "aria-pressed"?: boolean | "true" | "false" | "mixed";
  "aria-expanded"?: boolean | "true" | "false";
  "aria-controls"?: string;
  "aria-haspopup"?:
    | boolean
    | "false"
    | "true"
    | "menu"
    | "listbox"
    | "tree"
    | "grid"
    | "dialog";
  "data-testid"?: string;
}

/**
 * Shared action control — React Aria behavior, Feylore CSS.
 * `onPress` uses RAC. `onClick` binds a native click listener so handlers
 * receive a real MouseEvent (RAC strips `onClick` from DOM props).
 */
export function Button({
  variant = "default",
  size = "md",
  iconOnly = false,
  className = "",
  onClick,
  onPress,
  disabled,
  isDisabled,
  isBusy = false,
  type = "button",
  children,
  ...props
}: ButtonProps) {
  const variantCls = buttonVariantClass(variant);
  const sizeCls =
    size === "sm" ? styles.buttonSm : size === "lg" ? styles.buttonLg : "";
  const cls = [
    variantCls,
    sizeCls,
    iconOnly ? styles.buttonIcon : "",
    isBusy ? styles.buttonBusy : "",
  ]
    .filter(Boolean)
    .join(" ");
  const buttonRef = useRef<HTMLButtonElement | null>(null);
  const onClickRef = useRef(onClick);
  onClickRef.current = onClick;

  useEffect(() => {
    const node = buttonRef.current;
    if (!node || !onClick) return;
    const handleClick = (event: MouseEvent) => {
      onClickRef.current?.(
        event as unknown as React.MouseEvent<HTMLButtonElement>,
      );
    };
    node.addEventListener("click", handleClick);
    return () => node.removeEventListener("click", handleClick);
  }, [onClick]);

  return (
    <AriaButton
      {...props}
      ref={buttonRef}
      type={type}
      isDisabled={isDisabled ?? disabled ?? isBusy}
      aria-busy={isBusy || undefined}
      className={`motionSurface ${cls} ${className}`}
      data-effect="press"
      onPress={onPress}
    >
      {isBusy ? <span className={styles.spinner} aria-hidden="true" /> : null}
      {children}
    </AriaButton>
  );
}

export function ButtonLink({
  variant = "default",
  size = "md",
  className = "",
  ...props
}: LinkProps & {
  variant?: ButtonVariant;
  size?: "sm" | "md" | "lg";
}) {
  const variantCls = buttonVariantClass(variant);
  const sizeCls =
    size === "sm" ? styles.buttonSm : size === "lg" ? styles.buttonLg : "";
  return (
    <Link
      className={`${variantCls} ${sizeCls} ${className}`.trim()}
      {...props}
    />
  );
}

export function TextField({
  label,
  id,
  description,
  errorMessage,
  className = "",
  ...props
}: {
  label: string;
  id: string;
  description?: string;
  errorMessage?: string;
  className?: string;
} & React.InputHTMLAttributes<HTMLInputElement>) {
  const describedBy =
    [
      description ? `${id}-description` : null,
      errorMessage ? `${id}-error` : null,
    ]
      .filter(Boolean)
      .join(" ") || undefined;

  return (
    <div className={`${styles.field} ${className}`}>
      <label className={styles.label} htmlFor={id}>
        {label}
      </label>
      {description ? (
        <p id={`${id}-description`} className={styles.hint}>
          {description}
        </p>
      ) : null}
      <input
        className={styles.input}
        id={id}
        aria-invalid={errorMessage ? true : undefined}
        aria-describedby={describedBy}
        {...props}
      />
      {errorMessage ? (
        <p id={`${id}-error`} className={styles.error} role="alert">
          {errorMessage}
        </p>
      ) : null}
    </div>
  );
}

export function Input({
  className = "",
  ...props
}: React.InputHTMLAttributes<HTMLInputElement>) {
  return <input className={`${styles.control} ${className}`} {...props} />;
}

export function TextArea({
  className = "",
  ...props
}: React.TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return (
    <textarea
      className={`${styles.control} ${styles.textarea} ${className}`}
      {...props}
    />
  );
}

export function Select({
  className = "",
  ...props
}: React.SelectHTMLAttributes<HTMLSelectElement>) {
  return <select className={`${styles.control} ${className}`} {...props} />;
}

export function SearchField({
  value,
  onChange,
  label,
  clearLabel,
}: {
  value: string;
  onChange: (value: string) => void;
  label: string;
  clearLabel: string;
}) {
  return (
    <AriaSearchField
      aria-label={label}
      value={value}
      onChange={onChange}
      className={styles.searchField}
    >
      <Icon icon={UiSearchIcon} size="sm" />
      <AriaInput placeholder={label} />
      <AriaButton className={styles.searchClear} aria-label={clearLabel}>
        <Icon icon={UiCloseIcon} size="sm" />
      </AriaButton>
    </AriaSearchField>
  );
}

export function Checkbox({
  children,
  className = "",
  isSelected,
  defaultSelected,
  onChange,
  isDisabled,
  disabled,
  ...props
}: {
  children?: React.ReactNode;
  className?: string;
  isSelected?: boolean;
  defaultSelected?: boolean;
  onChange?: (isSelected: boolean) => void;
  isDisabled?: boolean;
  disabled?: boolean;
  name?: string;
  value?: string;
  id?: string;
}) {
  return (
    <AriaCheckbox
      {...props}
      isSelected={isSelected}
      defaultSelected={defaultSelected}
      onChange={onChange}
      isDisabled={isDisabled ?? disabled}
      className={`${styles.check} ${className}`}
    >
      <span className={styles.checkBox} aria-hidden="true" />
      {children ? <span>{children}</span> : null}
    </AriaCheckbox>
  );
}

export function Switch({
  children,
  className = "",
  isSelected,
  defaultSelected,
  checked,
  onChange,
  isDisabled,
  disabled,
  ...props
}: {
  children?: React.ReactNode;
  className?: string;
  isSelected?: boolean;
  defaultSelected?: boolean;
  checked?: boolean;
  onChange?: (isSelected: boolean) => void;
  isDisabled?: boolean;
  disabled?: boolean;
  id?: string;
  name?: string;
}) {
  return (
    <AriaSwitch
      {...props}
      isSelected={isSelected ?? checked}
      defaultSelected={defaultSelected}
      onChange={onChange}
      isDisabled={isDisabled ?? disabled}
      className={`${styles.switch} ${className}`}
    >
      <span className={styles.switchTrack} aria-hidden="true" />
      {children ? <span>{children}</span> : null}
    </AriaSwitch>
  );
}

export { Label };
