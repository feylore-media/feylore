import { createContext, useContext } from "react";
import type { SelfUserProfile, User } from "./api";
import type { BootstrapFailure } from "./bootstrap-request";

interface AuthState {
  user: User | null;
  profile: SelfUserProfile | null;
  loading: boolean;
  offline: boolean;
  error?: BootstrapFailure | null;
  refresh: () => Promise<void>;
  setUser: (user: User | null) => void;
}

export const AuthContext = createContext<AuthState | null>(null);

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used within AuthProvider");
  return ctx;
}

export function usePermission(permission: string): boolean {
  const { user } = useAuth();
  return user?.permissions.includes(permission) ?? false;
}

export function useAnyPermission(permissions: readonly string[]): boolean {
  const { user } = useAuth();
  if (!user) return false;
  return permissions.some((p) => user.permissions.includes(p));
}
