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
  saving = false,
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
  saving?: boolean;
  addLabel?: string;
  editLabel?: string;
  saveLabel?: string;
  cancelLabel?: string;
  resetLabel?: string;
}) {
  if (!editing) {
    return (
      <div className={styles.toolbar} role="toolbar" aria-label="Layout">
        <Button type="button" onClick={onEdit} isDisabled={saving}>
          {editLabel}
        </Button>
      </div>
    );
  }

  return (
    <div className={styles.toolbar} role="toolbar" aria-label="Layout editing">
      {onAdd ? (
        <Button type="button" onClick={onAdd} isDisabled={saving}>
          {addLabel}
        </Button>
      ) : null}
      <Button type="button" onClick={onReset} isDisabled={saving}>
        {resetLabel}
      </Button>
      <Button type="button" onClick={onCancel} isDisabled={saving}>
        {cancelLabel}
      </Button>
      <Button
        type="button"
        variant="primary"
        onClick={onSave}
        isDisabled={!dirty || saving}
      >
        {saveLabel}
      </Button>
    </div>
  );
}
