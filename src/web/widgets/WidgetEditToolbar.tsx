import { Button } from "../components/primitives";
import styles from "./widget-surface.module.css";

export function WidgetEditToolbar({
  editing,
  onEdit,
  onCancel,
  onSave,
  onReset,
  onAdd,
  dirty = false,
  addLabel = "Add widget",
  editLabel = "Edit layout",
  saveLabel = "Save layout",
  cancelLabel = "Cancel",
  resetLabel = "Reset to default",
}: {
  editing: boolean;
  onEdit: () => void;
  onCancel: () => void;
  onSave: () => void;
  onReset: () => void;
  onAdd?: () => void;
  dirty?: boolean;
  addLabel?: string;
  editLabel?: string;
  saveLabel?: string;
  cancelLabel?: string;
  resetLabel?: string;
}) {
  if (!editing) {
    return (
      <div className={styles.toolbar} role="toolbar" aria-label="Layout">
        <Button type="button" onClick={onEdit}>
          {editLabel}
        </Button>
      </div>
    );
  }

  return (
    <div className={styles.toolbar} role="toolbar" aria-label="Layout editing">
      {onAdd ? (
        <Button type="button" onClick={onAdd}>
          {addLabel}
        </Button>
      ) : null}
      <Button type="button" onClick={onReset}>
        {resetLabel}
      </Button>
      <Button type="button" onClick={onCancel}>
        {cancelLabel}
      </Button>
      <Button
        type="button"
        variant="primary"
        onClick={onSave}
        isDisabled={!dirty}
      >
        {saveLabel}
      </Button>
    </div>
  );
}
