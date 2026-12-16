import type { PresenceAvailabilityMode } from "@shared/presence";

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
