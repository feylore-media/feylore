import { lookup } from "node:dns/promises";
import { isIP } from "node:net";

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

function isPrivateIpv4(ip: string): boolean {
  const parts = ip.split(".").map((segment) => Number.parseInt(segment, 10));
  if (
    parts.length !== 4 ||
    parts.some((n) => Number.isNaN(n) || n < 0 || n > 255)
  ) {
    return true;
  }
  const [a, b] = parts as [number, number, number, number];
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  // CGNAT 100.64.0.0/10
  if (a === 100 && b >= 64 && b <= 127) return true;
  // Multicast & reserved 224.0.0.0/4+
  if (a >= 224) return true;
  return false;
}

export function isPrivateIp(rawIp: string): boolean {
  const ip = rawIp.trim().toLowerCase();
  if (
    ip === "::" ||
    ip === "::1" ||
    ip === "0:0:0:0:0:0:0:0" ||
    ip === "0:0:0:0:0:0:0:1"
  ) {
    return true;
  }
  // IPv4-mapped IPv6 addresses (e.g. ::ffff:127.0.0.1 or ::ffff:7f00:1)
  if (ip.startsWith("::ffff:")) {
    const mapped = ip.slice("::ffff:".length);
    if (mapped.includes(".")) return isPrivateIpv4(mapped);
    const hexParts = mapped.split(":");
    if (hexParts.length === 2) {
      const hi = Number.parseInt(hexParts[0]!, 16);
      const lo = Number.parseInt(hexParts[1]!, 16);
      if (!Number.isNaN(hi) && !Number.isNaN(lo)) {
        const v4 = `${(hi >> 8) & 0xff}.${hi & 0xff}.${(lo >> 8) & 0xff}.${lo & 0xff}`;
        return isPrivateIpv4(v4);
      }
    }
    return true;
  }
  if (ip.includes(".")) {
    return isPrivateIpv4(ip);
  }
  // IPv6 unique local (fc00::/7), link-local (fe80::/10), multicast (ff00::/8)
  if (
    ip.startsWith("fc") ||
    ip.startsWith("fd") ||
    ip.startsWith("fe8") ||
    ip.startsWith("fe9") ||
    ip.startsWith("fea") ||
    ip.startsWith("feb") ||
    ip.startsWith("ff")
  ) {
    return true;
  }
  return false;
}

async function assertPublicIssuerUrl(url: URL): Promise<void> {
  if (url.protocol !== "https:") {
    throw new OidcIssuerFetchError("Only HTTPS URLs are allowed", "scheme");
  }
  const hostname = url.hostname.toLowerCase();
  if (
    hostname === "localhost" ||
    hostname.endsWith(".local") ||
    hostname.endsWith(".internal")
  ) {
    throw new OidcIssuerFetchError("Blocked hostname", "hostname");
  }
  if (isIP(hostname)) {
    if (isPrivateIp(hostname)) {
      throw new OidcIssuerFetchError("Blocked IP range", "ip");
    }
    return;
  }
  const resolved = await lookup(hostname, { all: true });
  for (const entry of resolved) {
    if (isPrivateIp(entry.address)) {
      throw new OidcIssuerFetchError("Blocked resolved IP", "dns");
    }
  }
}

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

    if (!options.allowPrivateIssuer) {
      await assertPublicIssuerUrl(initialUrl);
    } else if (
      initialUrl.protocol !== "https:" &&
      initialUrl.protocol !== "http:"
    ) {
      throw new OidcIssuerFetchError("Unsupported URL scheme", "scheme");
    }

    const response = await fetch(input, {
      method: options.method,
      headers: options.headers,
      body: options.body,
      redirect: "manual",
      signal: controller.signal,
    });

    if (response.status >= 300 && response.status < 400) {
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
      if (!options.allowPrivateIssuer) {
        await assertPublicIssuerUrl(nextUrl);
      }
      return issuerBoundFetch(nextUrl, {
        ...options,
        redirectDepth: depth + 1,
      });
    }

    return response;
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
