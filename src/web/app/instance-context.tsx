import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useState,
  type ReactNode,
} from "react";
import {
  DEFAULT_PUBLIC_INSTANCE,
  publicInstanceSchema,
  type PublicInstance,
} from "@shared/application-config";
import type { ThemePreference } from "../theme/useTheme";
import { api } from "./api";
import { createBootstrapRequest } from "./bootstrap-request";

type InstanceContextValue = PublicInstance & {
  loaded: boolean;
  refresh: () => Promise<void>;
};

const InstanceContext = createContext<InstanceContextValue>({
  ...DEFAULT_PUBLIC_INSTANCE,
  loaded: false,
  refresh: async () => {},
});

async function fetchInstance(signal: AbortSignal): Promise<PublicInstance> {
  const json = await api<{ data?: unknown }>("/instance", { signal });
  const result = publicInstanceSchema.safeParse(json.data);
  if (!result.success) {
    throw new Error("Public instance settings response was invalid");
  }
  return result.data;
}

export function InstanceProvider({ children }: { children: ReactNode }) {
  const [instance, setInstance] = useState<PublicInstance>(
    DEFAULT_PUBLIC_INSTANCE,
  );
  const [loaded, setLoaded] = useState(false);
  const [request] = useState(() => createBootstrapRequest(fetchInstance));

  const refresh = useCallback(async () => {
    try {
      const next = await request.run();
      setInstance(next);
      setLoaded(true);
    } catch (error) {
      setLoaded(false);
      console.error(
        "Could not load public instance settings; decorative motion remains disabled.",
        error,
      );
      throw error;
    }
  }, [request]);

  useEffect(() => {
    void refresh().catch(() => undefined);
    return () => request.cancel();
  }, [refresh, request]);

  useEffect(() => {
    document.title = instance.displayName;
  }, [instance.displayName]);

  useEffect(() => {
    const link =
      document.querySelector<HTMLLinkElement>(
        'link[rel="icon"][data-instance]',
      ) ??
      (() => {
        const el = document.createElement("link");
        el.rel = "icon";
        el.setAttribute("data-instance", "true");
        document.head.appendChild(el);
        return el;
      })();

    if (instance.faviconUrl) {
      link.href = instance.faviconUrl;
      link.type = instance.faviconUrl.endsWith(".svg")
        ? "image/svg+xml"
        : "image/png";
    } else {
      link.href = "/favicon.svg";
      link.type = "image/svg+xml";
    }
  }, [instance.faviconUrl]);

  return (
    <InstanceContext.Provider value={{ ...instance, loaded, refresh }}>
      {children}
    </InstanceContext.Provider>
  );
}

export function useInstance(): InstanceContextValue {
  return useContext(InstanceContext);
}

export function useRefreshInstance(): () => Promise<void> {
  return useContext(InstanceContext).refresh;
}

export function useInstanceDefaultTheme(): ThemePreference {
  return useInstance().defaultTheme;
}

export function useInstanceDefaultLocale(): string {
  return useInstance().defaultLocale;
}

export function useInstanceDisplayName(): string {
  return useInstance().displayName;
}

export function useInstanceLogoUrl(): string | null {
  return useInstance().logoUrl;
}
