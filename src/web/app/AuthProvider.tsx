import { AuthContext } from "./auth-context";
import { clearReaderPreferenceSession } from "../reader/preferences/readerPreferences";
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
  useMemo,
  useState,
  type ReactNode,
} from "react";
import { PERMISSIONS } from "@shared/permissions";
import { useQueryClient } from "@tanstack/react-query";
import { fetchMe, type SelfUserProfile, type User } from "./api";
import { accountQueryScope } from "../query/query-keys";
import {
  bootstrapFailure,
  createBootstrapRequest,
  type BootstrapFailure,
} from "./bootstrap-request";

export function AuthProvider({ children }: { children: ReactNode }) {
  const queryClient = useQueryClient();
  const [user, setUserState] = useState<User | null>(null);
  const [profile, setProfile] = useState<SelfUserProfile | null>(null);
  const [offline, setOffline] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<BootstrapFailure | null>(null);
  const [request] = useState(() => createBootstrapRequest(fetchMe));

  const userRef = useRef(user);
  userRef.current = user;
  const generation = useRef(0);
  const previousQueryScope = useRef<readonly unknown[] | null>(null);
  const setUser = useCallback(
    (next: User | null) => {
      request.cancel();
      generation.current++;
      setError(null);
      setLoading(false);
      const permitted =
        next?.permissions.includes(PERMISSIONS.FILES_STREAM) &&
        next.permissions.includes(PERMISSIONS.DOWNLOADS_MANAGE);
      setDownloadAccount(next && permitted ? next.id : null);
      if (userRef.current?.id !== next?.id) {
        clearReaderPreferenceSession();
      }
      setOffline(false);
      setUserState(next);
      // A newly supplied account must never retain the previous profile. A
      // successful refresh supplies its matching profile in the same batch.
      setProfile(null);
      userRef.current = next;
    },
    [request],
  );

  const queryScope = useMemo(
    () => (user ? accountQueryScope(user) : null),
    [user],
  );
  const queryScopeId = queryScope ? JSON.stringify(queryScope) : null;
  useEffect(() => {
    const previous = previousQueryScope.current;
    if (previous && JSON.stringify(previous) !== queryScopeId) {
      void queryClient
        .cancelQueries({ queryKey: previous })
        .finally(() => queryClient.removeQueries({ queryKey: previous }));
    }
    previousQueryScope.current = queryScope;
  }, [queryClient, queryScope, queryScopeId]);

  const refresh = useCallback(
    async function refresh(): Promise<void> {
      const token = ++generation.current;
      // Keep an authenticated shell mounted during a background refresh.
      // Initial bootstrap and signed-out retries still show the loading state.
      if (!userRef.current) setLoading(true);
      setError(null);
      const marker = currentDownloadMarker();
      try {
        const res = await request.run();
        if (token !== generation.current) return;
        if (marker !== currentDownloadMarker()) return refresh();
        setUser(res.data.user);
        setProfile(res.data.profile ?? null);
      } catch (error) {
        if (token !== generation.current) return;
        if (marker !== currentDownloadMarker()) return refresh();
        const failure = bootstrapFailure(error);
        if (failure === "expired") setUser(null);
        else {
          setOffline(failure === "network" && offlineDownloads().length > 0);
          setError(failure);
        }
      } finally {
        if (token === generation.current) setLoading(false);
      }
    },
    [setUser, request],
  );

  useEffect(() => {
    // Retire API entries written before private responses were excluded.
    if (typeof caches !== "undefined")
      void caches.delete("feylore-api-cache").catch(() => {});
    void refresh();
    const cancel = () => {
      generation.current++;
      request.cancel();
    };
    return cancel;
  }, [refresh, request]);

  return (
    <AuthContext.Provider
      value={{ user, profile, loading, offline, error, refresh, setUser }}
    >
      {/* Reset all account-owned page data and unsaved drafts on a switch. */}
      <Fragment key={user?.id ?? "signed-out"}>{children}</Fragment>
    </AuthContext.Provider>
  );
}
