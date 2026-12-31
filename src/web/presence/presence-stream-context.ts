import { createContext, useContext } from "react";
import type {
  PresenceAvailabilityMode,
  PresenceSnapshot,
  PresenceStatusUpdateInput,
} from "@shared/presence";

export interface PresenceStreamContextValue {
  selfSnapshot: PresenceSnapshot | null;
  availabilityMode: PresenceAvailabilityMode;
  subscribe: (userId: string) => () => void;
  getSnapshot: (userId: string) => PresenceSnapshot | null | undefined;
  updateStatus: (input: PresenceStatusUpdateInput) => Promise<void>;
  refreshSelf: () => Promise<void>;
}

export const PresenceStreamContext =
  createContext<PresenceStreamContextValue | null>(null);

export function usePresenceStream(): PresenceStreamContextValue | null {
  return useContext(PresenceStreamContext);
}
