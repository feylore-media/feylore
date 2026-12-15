import type { ProfileCosmetics } from "@shared/profile-platform";

const API_BASE = "/api/v1";

export async function api<T>(
  path: string,
  options: RequestInit = {},
): Promise<T> {
  const isFormData = options.body instanceof FormData;
  const hasBody = options.body != null && options.body !== "";
  const headers = new Headers(options.headers);
  if (hasBody && !isFormData && !headers.has("content-type"))
    headers.set("content-type", "application/json");
  const res = await fetch(`${API_BASE}${path}`, {
    credentials: "include",
    cache: "no-store",
    ...options,
    headers,
  });

  const contentType = res.headers.get("content-type") ?? "";
  const json = contentType.includes("application/json")
    ? await res.json()
    : { error: { message: await res.text() } };

  if (!res.ok) {
    const retryAfter = res.headers.get("retry-after");
    const retryAt =
      retryAfter === null
        ? undefined
        : /^\d+(?:\.\d+)?$/.test(retryAfter)
          ? Date.now() + Number(retryAfter) * 1000
          : Date.parse(retryAfter);
    throw Object.assign(new Error(json.error?.message ?? "Request failed"), {
      status: res.status,
      retryAt: Number.isFinite(retryAt) ? retryAt : undefined,
    });
  }
  return json as T;
}

export async function apiText(path: string): Promise<string> {
  const res = await fetch(`${API_BASE}${path}`, { credentials: "include" });
  const text = await res.text();
  if (!res.ok) {
    let message = text || "Request failed";
    try {
      const body = JSON.parse(text) as { error?: { message?: string } };
      message = body.error?.message ?? message;
    } catch {
      // The response may be plain text rather than a JSON error.
    }
    throw new Error(message);
  }
  return text;
}

export interface User {
  id: string;
  email: string;
  username: string;
  displayName: string;
  locale?: string;
  theme?: "light" | "dark" | "system";
  permissions: string[];
  roleNames: string[];
  hasPassword?: boolean;
}

export interface SelfUserProfile {
  username: string;
  displayName: string;
  avatarUrl?: string;
  bio?: string | null;
  profileVisibility: "public" | "members" | "private";
  isOwner?: boolean;
  email: string;
  locale: string;
  profileJson: Record<string, unknown>;
  cosmetics?: ProfileCosmetics | null;
}

export async function fetchMe(signal?: AbortSignal): Promise<{
  data: { user: User | null; profile?: SelfUserProfile | null };
}> {
  return api("/auth/me", { signal });
}

export async function fetchSelfProfile(): Promise<{ data: SelfUserProfile }> {
  return api("/auth/me/profile");
}

export async function fetchSetupRequired(signal?: AbortSignal): Promise<{
  data: { required: boolean };
}> {
  return api("/auth/setup-required", { signal });
}
