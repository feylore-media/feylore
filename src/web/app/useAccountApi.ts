import { useContext, useMemo } from "react";
import { AuthContext } from "./auth-context";
import { api } from "./api";

// Capture the account of the initiating render, including across awaits. Cookies
// are shared by all tabs, so a later request can otherwise reach a new account.
export function accountApi(id?: string): typeof api {
  if (!id) return api;
  return <T>(path: string, options: RequestInit = {}) => {
    const headers = new Headers(options.headers);
    headers.set("x-feylore-expected-user-id", id);
    return api<T>(path, { ...options, headers });
  };
}
export function useAccountApi() {
  const id = useContext(AuthContext)?.user?.id;
  return useMemo(() => accountApi(id), [id]);
}
