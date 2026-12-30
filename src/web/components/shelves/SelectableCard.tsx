import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Checkbox } from "../primitives";

export function SelectableCard({
  selectionMode,
  selected,
  label,
  onToggle,
  children,
}: {
  selectionMode: boolean;
  selected: boolean;
  label: string;
  onToggle: () => void;
  children: ReactNode;
}) {
  const { t } = useTranslation("shelves");
  if (!selectionMode) return <>{children}</>;
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "4px" }}>
      <Checkbox
        isSelected={selected}
        onChange={onToggle}
        aria-label={t("selectItemNamed", {
          name: label,
          defaultValue: `Select ${label}`,
        })}
      >
        {t("selectItem", { defaultValue: "Select" })}
      </Checkbox>
      {children}
    </div>
  );
}
