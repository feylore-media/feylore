import { useState } from "react";
import { Button, TextField } from "../components/primitives";
import { FormSection } from "../components/ui/FormSection";
import { getWidgetDefinition } from "./registry";
import type { WidgetInstance } from "./types";

export function WidgetConfigForm({
  instance,
  onSave,
  onCancel,
}: {
  instance: WidgetInstance;
  onSave: (config: Record<string, unknown>) => void;
  onCancel: () => void;
}) {
  const definition = getWidgetDefinition(instance.definitionId);
  const [title, setTitle] = useState(
    String(instance.config?.title ?? definition?.name ?? ""),
  );

  if (!definition) {
    return (
      <p role="alert">Unknown widget definition: {instance.definitionId}</p>
    );
  }

  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        onSave({ ...instance.config, title });
      }}
    >
      <FormSection
        title={definition.name}
        description="Configuration is stored with the widget instance."
      >
        <TextField
          id={`widget-title-${instance.instanceId}`}
          label="Display title"
          value={title}
          onChange={(event) => setTitle(event.target.value)}
        />
        <div style={{ display: "flex", gap: "var(--space-2)" }}>
          <Button type="button" onClick={onCancel}>
            Cancel
          </Button>
          <Button type="submit" variant="primary">
            Save
          </Button>
        </div>
      </FormSection>
    </form>
  );
}
