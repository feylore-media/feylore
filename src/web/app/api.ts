import type { ProfileCosmetics } from "@shared/profile-platform";

const API_BASE = "/api/v1";

export interface ApiErrorDetails {
  formErrors?: string[];
  fieldErrors?: Record<string, string[] | undefined>;
  [key: string]: unknown;
}

export interface ApiError extends Error {
  status?: number;
  code?: string;
  details?: ApiErrorDetails;
  retryAt?: number;
}

export function formatApiError(err: unknown, fallback: string): string {
  if (!(err instanceof Error)) return fallback;
  const apiErr = err as ApiError;
  const details = apiErr.details;
  if (details && typeof details === "object") {
    const fieldErrors = details.fieldErrors;
    if (fieldErrors && typeof fieldErrors === "object") {
      const parts: string[] = [];
      for (const [field, messages] of Object.entries(fieldErrors)) {
        if (Array.isArray(messages) && messages.length > 0 && messages[0]) {
          const label = field
            .replace(/([A-Z])/g, " $1")
            .replace(/^./, (c) => c.toUpperCase())
            .trim();
          parts.push(`${label}: ${messages[0]}`);
        }
      }
      if (parts.length > 0) return parts.join(" · ");
    }
    const formErrors = details.formErrors;
    if (Array.isArray(formErrors) && formErrors.length > 0 && formErrors[0]) {
      return formErrors[0];
    }
  }
  return err.message || fallback;
}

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
    const err: ApiError = Object.assign(
      new Error(json.error?.message ?? "Request failed"),
      {
        status: res.status,
        code:
          typeof json.error?.code === "string" ? json.error.code : undefined,
        details:
          json.error?.details && typeof json.error.details === "object"
            ? (json.error.details as ApiErrorDetails)
            : undefined,
        retryAt: Number.isFinite(retryAt) ? retryAt : undefined,
      },
    );
    throw err;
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
  displayName: string;
  discriminator: string;
  profileHandle: string;
  locale?: string;
  theme?: "light" | "dark" | "system";
  permissions: string[];
  roleNames: string[];
  hasPassword?: boolean;
}

export interface SelfUserProfile {
  id: string;
  displayName: string;
  discriminator: string;
  profileHandle: string;
  avatarUrl?: string;
  bio?: string | null;
  profileVisibility: "app" | "followers" | "private";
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
