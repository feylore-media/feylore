import { Children, cloneElement, isValidElement } from "react";
import styles from "./forms.module.css";

export function FormField({
  label,
  htmlFor,
  description,
  error,
  required,
  children,
  className = "",
}: {
  label: string;
  htmlFor?: string;
  description?: string;
  error?: string;
  required?: boolean;
  children: React.ReactNode;
  className?: string;
}) {
  const descriptionId = htmlFor ? `${htmlFor}-description` : undefined;
  const errorId = htmlFor ? `${htmlFor}-error` : undefined;
  const describedBy =
    [description && descriptionId, error && errorId]
      .filter(Boolean)
      .join(" ") || undefined;

  const control = (() => {
    if (!describedBy || !isValidElement(children)) return children;
    const child = Children.only(children) as React.ReactElement<{
      "aria-describedby"?: string;
    }>;
    const existing = child.props["aria-describedby"];
    return cloneElement(child, {
      "aria-describedby": existing ? `${existing} ${describedBy}` : describedBy,
    });
  })();

  return (
    <div className={`${styles.field} ${className}`}>
      <label className={styles.label} htmlFor={htmlFor}>
        {label}
        {required ? (
          <span className={styles.required} aria-hidden="true">
            *
          </span>
        ) : null}
      </label>
      {description ? (
        <p id={descriptionId} className={styles.hint}>
          {description}
        </p>
      ) : null}
      {control}
      {error ? (
        <p id={errorId} className={styles.error} role="alert">
          {error}
        </p>
      ) : null}
    </div>
  );
}
