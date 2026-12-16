import { useTranslation } from "react-i18next";
import type { PresenceAvailabilityMode } from "@shared/presence";
import { Select } from "../primitives";
import { StatusIndicator } from "../ui";

export const AVAILABILITY_META: ReadonlyArray<{
  value: PresenceAvailabilityMode;
  defaultLabel: string;
  role: "success" | "warning" | "danger" | "neutral";
}> = [
  { value: "auto", defaultLabel: "Automatic", role: "success" },
  { value: "online", defaultLabel: "Online", role: "success" },
  { value: "idle", defaultLabel: "Idle", role: "warning" },
  { value: "dnd", defaultLabel: "Do not disturb", role: "danger" },
  { value: "invisible", defaultLabel: "Invisible", role: "neutral" },
];

export interface AvailabilitySelectorProps {
  id?: string;
  value: PresenceAvailabilityMode;
  disabled?: boolean;
  onChange: (mode: PresenceAvailabilityMode) => void;
  ariaLabel?: string;
  compact?: boolean;
}

/**
 * Compact, accessible availability mode selector shared between
 * Settings -> Activity & Status and the AccountMenu.
 */
export function AvailabilitySelector({
  id,
  value,
  disabled,
  onChange,
  ariaLabel,
  compact = false,
}: AvailabilitySelectorProps) {
  const { t } = useTranslation(["settings", "common"]);
  const active =
    AVAILABILITY_META.find((m) => m.value === value) ?? AVAILABILITY_META[0]!;

  return (
    <div
      style={{
        display: "inline-flex",
        alignItems: "center",
        gap: "var(--space-2)",
        width: compact ? "100%" : undefined,
      }}
    >
      <StatusIndicator
        role={active.role}
        variant="dot"
        label=""
        aria-hidden="true"
      />
      <Select
        id={id}
        aria-label={
          ariaLabel ??
          t("common:availability", { defaultValue: "Availability" })
        }
        value={value}
        disabled={disabled}
        style={compact ? { flex: 1, minWidth: 0 } : { minWidth: "12rem" }}
        onChange={(e) => onChange(e.target.value as PresenceAvailabilityMode)}
      >
        {AVAILABILITY_META.map((opt) => (
          <option key={opt.value} value={opt.value}>
            {t(`settings:availability_${opt.value}`, {
              defaultValue: opt.defaultLabel,
            })}
          </option>
        ))}
      </Select>
    </div>
  );
}
