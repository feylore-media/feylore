import { AuthContext } from "./auth-context";
import {
  setDownloadAccount,
  offlineDownloads,
} from "../downloads/offlineSession";
import { useCallback, useEffect, useState, type ReactNode } from "react";
import { PERMISSIONS } from "@shared/permissions";
import { fetchMe, type SelfUserProfile, type User } from "./api";

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUserState] = useState<User | null>(null);
  const [profile, setProfile] = useState<SelfUserProfile | null>(null);
  const [offline, setOffline] = useState(false);
  const [loading, setLoading] = useState(true);

  const setUser = useCallback((next: User | null) => {
    const permitted =
      next?.permissions.includes(PERMISSIONS.FILES_STREAM) &&
      next.permissions.includes(PERMISSIONS.DOWNLOADS_MANAGE);
    setDownloadAccount(next && permitted ? next.id : null);
    setOffline(false);
    setUserState(next);
    if (!next) setProfile(null);
  }, []);

  const refresh = useCallback(async () => {
    try {
      const res = await fetchMe();
      setUser(res.data.user);
      setProfile(res.data.profile ?? null);
    } catch (error) {
      if (error instanceof TypeError && !navigator.onLine) {
        setOffline(offlineDownloads().length > 0);
        setUserState(null);
      } else setUser(null);
      setProfile(null);
    } finally {
      setLoading(false);
    }
  }, [setUser]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  return (
    <AuthContext.Provider
      value={{ user, profile, loading, offline, refresh, setUser }}
    >
      {children}
    </AuthContext.Provider>
  );
}
