import {
  Button as AriaButton,
  Checkbox as AriaCheckbox,
  SearchField as AriaSearchField,
  Switch as AriaSwitch,
  Input as AriaInput,
  Label,
  type PressEvent,
} from "react-aria-components";
import { Link, type LinkProps } from "react-router";
import { Icon } from "./icons/Icon";
import { UiCloseIcon, UiSearchIcon } from "./icons/ui-icons";
import styles from "./primitives.module.css";

type NativeClick = React.MouseEventHandler<HTMLButtonElement>;

function bridgePress(
  onPress: ((event: PressEvent) => void) | undefined,
  onClick: NativeClick | undefined,
) {
  if (!onPress && !onClick) return undefined;
  return (event: PressEvent) => {
    onPress?.(event);
    onClick?.(event as unknown as React.MouseEvent<HTMLButtonElement>);
  };
}

export interface ButtonProps {
  variant?: "default" | "primary";
  className?: string;
  style?: React.CSSProperties;
  title?: string;
  children?: React.ReactNode;
  onClick?: NativeClick;
  onPress?: (event: PressEvent) => void;
  isDisabled?: boolean;
  disabled?: boolean;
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

/** Shared action control — React Aria behavior, Feylore CSS, onClick retained. */
export function Button({
  variant = "default",
  className = "",
  onClick,
  onPress,
  disabled,
  isDisabled,
  type = "button",
  children,
  ...props
}: ButtonProps) {
  const cls = variant === "primary" ? styles.buttonPrimary : styles.button;
  return (
    <AriaButton
      {...props}
      type={type}
      isDisabled={isDisabled ?? disabled}
      className={`motionSurface ${cls} ${className}`}
      data-effect="press"
      onPress={bridgePress(onPress, onClick)}
    >
      {children}
    </AriaButton>
  );
}

export function ButtonLink({
  variant = "default",
  className = "",
  ...props
}: LinkProps & { variant?: "default" | "primary" }) {
  const cls = variant === "primary" ? styles.buttonPrimary : styles.button;
  return <Link className={`${cls} ${className}`} {...props} />;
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
