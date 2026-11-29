import styles from "./primitives.module.css";
import { Link, type LinkProps } from "react-router";
import { Icon } from "./icons/Icon";
import { UiCloseIcon, UiSearchIcon } from "./icons/ui-icons";

interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: "default" | "primary";
}

export function Button({
  variant = "default",
  className = "",
  ...props
}: ButtonProps) {
  const cls = variant === "primary" ? styles.buttonPrimary : styles.button;
  return <button className={`${cls} ${className}`} {...props} />;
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
  ...props
}: {
  label: string;
  id: string;
} & React.InputHTMLAttributes<HTMLInputElement>) {
  return (
    <div className={styles.field}>
      <label className={styles.label} htmlFor={id}>
        {label}
      </label>
      <input className={styles.input} id={id} {...props} />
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
    <div className={styles.searchField}>
      <Icon icon={UiSearchIcon} size="sm" />
      <input
        type="search"
        value={value}
        onChange={(event) => onChange(event.target.value)}
        placeholder={label}
        aria-label={label}
      />
      {value && (
        <button
          type="button"
          onClick={() => onChange("")}
          aria-label={clearLabel}
        >
          <Icon icon={UiCloseIcon} size="sm" />
        </button>
      )}
    </div>
  );
}
