import { AuthContext } from "./auth-context";
import {
  setDownloadAccount,
  currentDownloadMarker,
  offlineDownloads,
} from "../downloads/offlineSession";
import {
  Fragment,
  useRef,
  useCallback,
  useEffect,
  useState,
  type ReactNode,
} from "react";
import { PERMISSIONS } from "@shared/permissions";
import { fetchMe, type SelfUserProfile, type User } from "./api";

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUserState] = useState<User | null>(null);
  const [profile, setProfile] = useState<SelfUserProfile | null>(null);
  const [offline, setOffline] = useState(false);
  const [loading, setLoading] = useState(true);

  const generation = useRef(0);
  const setUser = useCallback((next: User | null) => {
    generation.current++;
    setLoading(false);
    const permitted =
      next?.permissions.includes(PERMISSIONS.FILES_STREAM) &&
      next.permissions.includes(PERMISSIONS.DOWNLOADS_MANAGE);
    setDownloadAccount(next && permitted ? next.id : null);
    setOffline(false);
    setUserState(next);
    if (!next) setProfile(null);
  }, []);

  const refresh = useCallback(
    async function refresh(): Promise<void> {
      const token = ++generation.current;
      const marker = currentDownloadMarker();
      try {
        const res = await fetchMe();
        if (token !== generation.current) return;
        if (marker !== currentDownloadMarker()) return refresh();
        setUser(res.data.user);
        setProfile(res.data.profile ?? null);
      } catch (error) {
        if (token !== generation.current) return;
        if (marker !== currentDownloadMarker()) return refresh();
        const status =
          error instanceof Error && "status" in error
            ? error.status
            : undefined;
        if (status === 401 || status === 403) setUser(null);
        else {
          setOffline(offlineDownloads().length > 0);
          setUserState(null);
        }
        setProfile(null);
      } finally {
        if (token === generation.current) setLoading(false);
      }
    },
    [setUser],
  );

  useEffect(() => {
    // Retire API entries written before private responses were excluded.
    if (typeof caches !== "undefined")
      void caches.delete("feylore-api-cache").catch(() => {});
    void refresh();
    const cancel = () => {
      generation.current++;
    };
    return cancel;
  }, [refresh]);

  return (
    <AuthContext.Provider
      value={{ user, profile, loading, offline, refresh, setUser }}
    >
      {/* Reset all account-owned page data and unsaved drafts on a switch. */}
      <Fragment key={user?.id ?? "signed-out"}>{children}</Fragment>
    </AuthContext.Provider>
  );
}
