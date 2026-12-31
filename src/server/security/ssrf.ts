import { lookup } from "node:dns/promises";
import type { LookupAddress } from "node:dns";
import http from "node:http";
import https from "node:https";
import { isIP } from "node:net";
import { Readable } from "node:stream";

export class SsrfValidationError extends Error {
  constructor(
    message: string,
    readonly code:
      "invalid_url" | "scheme" | "hostname" | "ip" | "dns" | "max_bytes",
  ) {
    super(message);
    this.name = "SsrfValidationError";
  }
}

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

/**
 * Checks whether an IPv4 or IPv6 literal belongs to loopback, private,
 * link-local, CGNAT, unspecified, multicast, or IPv4-mapped private ranges.
 */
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

export interface SafeUrlOptions {
  allowPrivate?: boolean;
  allowHttp?: boolean;
}

export interface ResolvedSafeUrl {
  url: URL;
  resolvedAddresses: LookupAddress[];
}

/**
 * Validates scheme, hostname, and resolved IP addresses, returning the pinned
 * address list for socket-level connection pinning.
 */
export async function resolveSafeUrl(
  urlString: string,
  options: SafeUrlOptions = {},
): Promise<ResolvedSafeUrl> {
  let url: URL;
  try {
    url = new URL(urlString);
  } catch {
    throw new SsrfValidationError("Invalid URL", "invalid_url");
  }

  const allowedScheme =
    url.protocol === "https:" ||
    (options.allowHttp && url.protocol === "http:");
  if (!allowedScheme) {
    throw new SsrfValidationError(
      options.allowHttp
        ? "Unsupported URL scheme"
        : "Only HTTPS URLs are allowed",
      "scheme",
    );
  }

  if (options.allowPrivate) {
    return { url, resolvedAddresses: [] };
  }

  const rawHost = url.hostname.toLowerCase();
  const hostname =
    rawHost.startsWith("[") && rawHost.endsWith("]")
      ? rawHost.slice(1, -1)
      : rawHost;
  if (
    hostname === "localhost" ||
    hostname.endsWith(".local") ||
    hostname.endsWith(".internal")
  ) {
    throw new SsrfValidationError("Blocked hostname", "hostname");
  }

  const literalFamily = isIP(hostname);
  if (literalFamily) {
    if (isPrivateIp(hostname)) {
      throw new SsrfValidationError("Blocked IP range", "ip");
    }
    return {
      url,
      resolvedAddresses: [{ address: hostname, family: literalFamily }],
    };
  }

  const resolved = await lookup(hostname, { all: true });
  if (resolved.length === 0) {
    throw new SsrfValidationError(
      "DNS resolution returned no addresses",
      "dns",
    );
  }
  for (const entry of resolved) {
    if (isPrivateIp(entry.address)) {
      throw new SsrfValidationError("Blocked resolved IP", "dns");
    }
  }
  return { url, resolvedAddresses: resolved };
}

function isMockedFetch(): boolean {
  return (
    typeof globalThis.fetch === "function" &&
    ("mock" in globalThis.fetch || globalThis.fetch.name === "spy")
  );
}

/**
 * Executes an HTTP/HTTPS request pinned to the pre-validated DNS addresses
 * so a second DNS lookup cannot rebind to a private IP.
 */
export async function pinnedFetch(
  url: URL,
  resolvedAddresses: LookupAddress[],
  init: {
    method?: string;
    headers?: Record<string, string> | Headers;
    body?: string | URLSearchParams | null;
    signal?: AbortSignal;
  } = {},
): Promise<Response> {
  if (isMockedFetch() || resolvedAddresses.length === 0) {
    return globalThis.fetch(url.toString(), {
      method: init.method ?? "GET",
      headers: init.headers,
      body: init.body,
      signal: init.signal,
      redirect: "manual",
    });
  }

  const isHttps = url.protocol === "https:";
  const transport = isHttps ? https : http;
  const headersObj: Record<string, string> = {};
  if (init.headers instanceof Headers) {
    init.headers.forEach((v, k) => {
      headersObj[k] = v;
    });
  } else if (init.headers) {
    Object.assign(headersObj, init.headers);
  }
  const bodyStr =
    init.body instanceof URLSearchParams
      ? init.body.toString()
      : (init.body ?? undefined);

  return new Promise<Response>((resolve, reject) => {
    const req = transport.request(
      url,
      {
        method: init.method ?? "GET",
        headers: headersObj,
        signal: init.signal,
        ...(isHttps ? { servername: url.hostname } : {}),
        lookup: ((_hostname, opts, cb) => {
          if (typeof opts === "object" && opts && "all" in opts && opts.all) {
            cb(null, resolvedAddresses);
          } else {
            const first = resolvedAddresses[0]!;
            cb(null, first.address, first.family);
          }
        }) as http.RequestOptions["lookup"],
      },
      (res) => {
        const resHeaders = new Headers();
        for (const [k, v] of Object.entries(res.headers)) {
          if (Array.isArray(v)) {
            for (const item of v) resHeaders.append(k, item);
          } else if (v !== undefined) {
            resHeaders.set(k, v);
          }
        }
        const status = res.statusCode ?? 200;
        const hasBody = status !== 204 && status !== 304 && status !== 205;
        const webBody = hasBody
          ? (Readable.toWeb(res) as ReadableStream<Uint8Array>)
          : null;
        resolve(
          new Response(webBody, {
            status,
            statusText: res.statusMessage ?? "",
            headers: resHeaders,
          }),
        );
      },
    );
    req.on("error", reject);
    if (bodyStr !== undefined) {
      req.write(bodyStr);
    }
    req.end();
  });
}

/**
 * Wraps a Response body stream to abort if it exceeds `maxBytes`.
 */
export function enforceResponseMaxBytes(
  response: Response,
  maxBytes: number,
  onLimit: (bytes: number) => Error,
): Response {
  const contentLength = response.headers.get("content-length");
  if (contentLength) {
    const len = Number.parseInt(contentLength, 10);
    if (Number.isFinite(len) && len > maxBytes) {
      void response.body?.cancel();
      throw onLimit(maxBytes);
    }
  }
  if (!response.body) return response;

  let received = 0;
  const reader = response.body.getReader();
  const cappedStream = new ReadableStream<Uint8Array>({
    async pull(controller) {
      const { done, value } = await reader.read();
      if (done) {
        controller.close();
        return;
      }
      received += value.byteLength;
      if (received > maxBytes) {
        await reader.cancel();
        controller.error(onLimit(maxBytes));
        return;
      }
      controller.enqueue(value);
    },
    cancel(reason) {
      return reader.cancel(reason);
    },
  });

  return new Response(cappedStream, {
    status: response.status,
    statusText: response.statusText,
    headers: response.headers,
  });
}
