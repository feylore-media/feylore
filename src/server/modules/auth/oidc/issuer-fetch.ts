import {
  enforceResponseMaxBytes,
  isPrivateIp,
  pinnedFetch,
  resolveSafeUrl,
  SsrfValidationError,
} from "../../../security/ssrf.js";

export { isPrivateIp };

export class OidcIssuerFetchError extends Error {
  constructor(
    message: string,
    readonly code: string,
  ) {
    super(message);
    this.name = "OidcIssuerFetchError";
  }
}

const MAX_REDIRECTS = 5;
const DEFAULT_MAX_BYTES = 10 * 1024 * 1024;

function assertSameOrigin(url: URL, issuerOrigin: string): void {
  if (url.origin !== issuerOrigin) {
    throw new OidcIssuerFetchError(
      "OIDC request escaped configured issuer origin",
      "origin",
    );
  }
}

export interface IssuerBoundFetchOptions {
  issuerOrigin: string;
  allowPrivateIssuer: boolean;
  timeoutMs?: number;
  maxBytes?: number;
  maxRedirects?: number;
  redirectDepth?: number;
  method?: string;
  headers?: Record<string, string> | Headers;
  body?: string | URLSearchParams | null;
}

/**
 * Fetch restricted to the configured OIDC issuer origin.
 * Redirects that leave the issuer origin are rejected.
 */
export async function issuerBoundFetch(
  input: string | URL | Request,
  options: IssuerBoundFetchOptions,
): Promise<Response> {
  const timeoutMs = options.timeoutMs ?? 15_000;
  const maxBytes = options.maxBytes ?? DEFAULT_MAX_BYTES;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const initialUrl =
      input instanceof Request
        ? new URL(input.url)
        : input instanceof URL
          ? input
          : new URL(input);

    assertSameOrigin(initialUrl, options.issuerOrigin);

    let resolvedAddresses: Awaited<
      ReturnType<typeof resolveSafeUrl>
    >["resolvedAddresses"] = [];
    try {
      const resolved = await resolveSafeUrl(initialUrl.toString(), {
        allowPrivate: options.allowPrivateIssuer,
        allowHttp: options.allowPrivateIssuer,
      });
      resolvedAddresses = resolved.resolvedAddresses;
    } catch (err) {
      if (err instanceof SsrfValidationError) {
        throw new OidcIssuerFetchError(err.message, err.code);
      }
      throw err;
    }

    const response = await pinnedFetch(initialUrl, resolvedAddresses, {
      method: options.method,
      headers: options.headers,
      body: options.body,
      signal: controller.signal,
    });

    if (response.status >= 300 && response.status < 400) {
      await response.body?.cancel();
      const depth = options.redirectDepth ?? 0;
      const limit = options.maxRedirects ?? MAX_REDIRECTS;
      if (depth >= limit) {
        throw new OidcIssuerFetchError("Too many OIDC redirects", "redirect");
      }
      const location = response.headers.get("location");
      if (!location?.trim()) {
        throw new OidcIssuerFetchError("Redirect without location", "redirect");
      }
      const nextUrl = new URL(location.trim(), initialUrl);
      assertSameOrigin(nextUrl, options.issuerOrigin);
      return issuerBoundFetch(nextUrl, {
        ...options,
        redirectDepth: depth + 1,
      });
    }

    return enforceResponseMaxBytes(
      response,
      maxBytes,
      (limit) =>
        new OidcIssuerFetchError(
          `Response exceeded max size (${limit} bytes)`,
          "max_bytes",
        ),
    );
  } catch (err) {
    if (err instanceof OidcIssuerFetchError) throw err;
    if (err instanceof Error && err.name === "AbortError") {
      throw new OidcIssuerFetchError("Request timed out", "timeout");
    }
    throw new OidcIssuerFetchError(
      err instanceof Error ? err.message : "Fetch failed",
      "fetch",
    );
  } finally {
    clearTimeout(timer);
  }
}

export function createIssuerBoundFetch(
  issuerOrigin: string,
  allowPrivateIssuer: boolean,
): (input: string | URL | Request, init?: RequestInit) => Promise<Response> {
  return (input, init) =>
    issuerBoundFetch(input as string | URL | Request, {
      issuerOrigin,
      allowPrivateIssuer,
      method: init?.method,
      headers: init?.headers as Record<string, string> | Headers | undefined,
      body:
        typeof init?.body === "string" || init?.body instanceof URLSearchParams
          ? init.body
          : init?.body == null
            ? null
            : String(init.body),
    });
}
