import { Input } from "../primitives";
import { FormField } from "./FormField";
import styles from "./advanced.module.css";

export interface PropertyEditorItem {
  id: string;
  label: string;
  value: string;
  description?: string;
  readOnly?: boolean;
}

export function PropertyEditor({
  items,
  onChange,
  className = "",
}: {
  items: PropertyEditorItem[];
  onChange?: (id: string, value: string) => void;
  className?: string;
}) {
  return (
    <div className={`${styles.propertyEditor} ${className}`}>
      {items.map((item) => (
        <FormField
          key={item.id}
          label={item.label}
          htmlFor={`property-${item.id}`}
          description={item.description}
        >
          <Input
            id={`property-${item.id}`}
            value={item.value}
            readOnly={item.readOnly || !onChange}
            onChange={(event) => onChange?.(item.id, event.target.value)}
          />
        </FormField>
      ))}
    </div>
  );
}
