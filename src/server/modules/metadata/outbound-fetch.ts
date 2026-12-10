import { lookup } from "node:dns/promises";
import { isIP } from "node:net";
import { AsyncLocalStorage } from "node:async_hooks";
import {
  providerRequestControls,
  ProviderUnavailableError,
} from "./provider-infrastructure.js";

/** Carries a bundled provider's cancellation through its existing HTTP client. */
export const metadataRequestScope = new AsyncLocalStorage<AbortSignal>();

const DEFAULT_TIMEOUT_MS = 15_000;
const DEFAULT_MAX_BYTES = 5 * 1024 * 1024;
const DEFAULT_BUFFER_MAX_REDIRECTS = 5;

export interface OutboundFetchOptions {
  signal?: AbortSignal;
  method?: "GET" | "POST" | "HEAD";
  headers?: Record<string, string>;
  body?: string;
  timeoutMs?: number;
  maxBytes?: number;
  /** Follow up to N HTTPS redirects, revalidating each hop. Default 0. */
  maxRedirects?: number;
}

export class OutboundFetchError extends Error {
  constructor(
    message: string,
    readonly code: string,
    readonly status?: number,
  ) {
    super(message);
    this.name = "OutboundFetchError";
  }
}

function isPrivateIp(ip: string): boolean {
  if (ip === "127.0.0.1" || ip === "::1" || ip === "0.0.0.0") return true;
  if (ip.startsWith("10.")) return true;
  if (ip.startsWith("192.168.")) return true;
  if (ip.startsWith("169.254.")) return true;
  if (ip.startsWith("172.")) {
    const second = Number.parseInt(ip.split(".")[1] ?? "0", 10);
    if (second >= 16 && second <= 31) return true;
  }
  if (ip.startsWith("fc") || ip.startsWith("fd") || ip.startsWith("fe80:"))
    return true;
  return false;
}

export async function assertSafeUrl(urlString: string): Promise<URL> {
  let url: URL;
  try {
    url = new URL(urlString);
  } catch {
    throw new OutboundFetchError("Invalid URL", "invalid_url");
  }
  if (url.protocol !== "https:") {
    throw new OutboundFetchError("Only HTTPS URLs are allowed", "scheme");
  }
  const hostname = url.hostname.toLowerCase();
  if (
    hostname === "localhost" ||
    hostname.endsWith(".local") ||
    hostname.endsWith(".internal")
  ) {
    throw new OutboundFetchError("Blocked hostname", "hostname");
  }
  if (isIP(hostname)) {
    if (isPrivateIp(hostname)) {
      throw new OutboundFetchError("Blocked IP range", "ip");
    }
    return url;
  }
  const resolved = await lookup(hostname, { all: true });
  for (const entry of resolved) {
    if (isPrivateIp(entry.address)) {
      throw new OutboundFetchError("Blocked resolved IP", "dns");
    }
  }
  return url;
}

function redirectTarget(response: Response, currentUrl: URL): string {
  const location = response.headers.get("location");
  if (!location?.trim()) {
    throw new OutboundFetchError("Redirect without location", "redirect");
  }
  return new URL(location.trim(), currentUrl).toString();
}

async function outboundFetchResponse(
  urlString: string,
  options: OutboundFetchOptions = {},
): Promise<{
  response: Response;
  signal: AbortSignal;
  verify: () => Promise<void>;
  release: () => Promise<void>;
}> {
  const maxRedirects = options.maxRedirects ?? 0;
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const cancellation = options.signal ?? metadataRequestScope.getStore();
  const signal = AbortSignal.any([
    AbortSignal.timeout(timeoutMs),
    ...(cancellation ? [cancellation] : []),
  ]);

  let currentUrl = urlString;
  let redirectsFollowed = 0;

  try {
    for (;;) {
      signal.throwIfAborted();
      const url = await assertSafeUrl(currentUrl);
      const controls = providerRequestControls.getStore();
      const admission = await controls?.acquire(signal);
      const requestSignal = admission?.signal ?? signal;
      const release = admission?.release ?? (async () => {});
      let received = false;
      try {
        const response = await fetch(url.toString(), {
          method: options.method ?? "GET",
          headers: options.headers,
          body: options.body,
          signal: requestSignal,
          redirect: "manual",
        });
        received = true;
        await admission?.verify();
        await controls?.observe(response.status, response.headers);
        if (response.status >= 300 && response.status < 400) {
          await response.body?.cancel();
          if (redirectsFollowed >= maxRedirects)
            throw new OutboundFetchError(
              maxRedirects === 0
                ? "Redirects are not allowed"
                : "Too many redirects",
              "redirect",
            );
          currentUrl = redirectTarget(response, url);
          redirectsFollowed++;
          await release();
          continue;
        }
        return {
          response,
          signal: requestSignal,
          verify: admission?.verify ?? (async () => {}),
          release,
        };
      } catch (error) {
        await release();
        if (
          !received &&
          !cancellation?.aborted &&
          !(requestSignal.reason instanceof ProviderUnavailableError)
        )
          await controls?.failure();
        throw error;
      }
    }
  } catch (err) {
    if (
      err instanceof OutboundFetchError ||
      err instanceof ProviderUnavailableError
    )
      throw err;
    if (err instanceof Error && err.name === "AbortError") {
      throw new OutboundFetchError("Request timed out", "timeout");
    }
    throw new OutboundFetchError(
      err instanceof Error ? err.message : "Fetch failed",
      "fetch",
    );
  }
}

export async function outboundFetch(
  urlString: string,
  options: OutboundFetchOptions = {},
): Promise<{ status: number; body: string; headers: Headers }> {
  const maxBytes = options.maxBytes ?? DEFAULT_MAX_BYTES;
  let release = async () => {};
  let admitted: Awaited<ReturnType<typeof outboundFetchResponse>> | undefined;
  try {
    admitted = await outboundFetchResponse(urlString, options);
    const { response } = admitted;
    release = admitted.release;
    const reader = response.body?.getReader();
    if (!reader) {
      return { status: response.status, body: "", headers: response.headers };
    }
    const chunks: Uint8Array[] = [];
    let total = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        throw new OutboundFetchError("Response too large", "size");
      }
      chunks.push(value);
    }
    admitted.signal.throwIfAborted();
    await admitted.verify();
    const body = Buffer.concat(chunks).toString("utf8");
    return { status: response.status, body, headers: response.headers };
  } catch (err) {
    if (
      admitted &&
      !(options.signal ?? metadataRequestScope.getStore())?.aborted &&
      !(err instanceof ProviderUnavailableError) &&
      !(admitted.signal.reason instanceof ProviderUnavailableError)
    )
      await providerRequestControls.getStore()?.failure();
    if (
      err instanceof OutboundFetchError ||
      err instanceof ProviderUnavailableError
    )
      throw err;
    throw new OutboundFetchError(
      err instanceof Error ? err.message : "Fetch failed",
      "fetch",
    );
  } finally {
    await release();
  }
}

export async function outboundFetchJson<T>(
  urlString: string,
  options: OutboundFetchOptions = {},
): Promise<T> {
  const { status, body } = await outboundFetch(urlString, options);
  if (status < 200 || status >= 300) {
    throw new OutboundFetchError(`HTTP ${status}`, "http", status);
  }
  return JSON.parse(body) as T;
}

/** Long dataset transfers retain the same URL, cancellation and size checks. */
export async function outboundFetchStream<T>(
  url: string,
  options: OutboundFetchOptions,
  consume: (
    chunks: AsyncIterable<Uint8Array>,
    headers: Headers,
    status: number,
  ) => Promise<T>,
): Promise<T> {
  const admitted = await outboundFetchResponse(url, options);
  const reader = admitted.response.body?.getReader();
  try {
    if (!admitted.response.ok)
      throw new OutboundFetchError(
        `HTTP ${admitted.response.status}`,
        "http",
        admitted.response.status,
      );
    async function* chunks() {
      let total = 0;
      if (reader)
        for (;;) {
          admitted.signal.throwIfAborted();
          const { done, value } = await reader.read();
          if (done) break;
          total += value.byteLength;
          if (total > (options.maxBytes ?? DEFAULT_MAX_BYTES))
            throw new OutboundFetchError("Response too large", "size");
          yield value;
        }
      admitted.signal.throwIfAborted();
      await admitted.verify();
    }
    return await consume(
      chunks(),
      admitted.response.headers,
      admitted.response.status,
    );
  } finally {
    await reader?.cancel().catch(() => {});
    reader?.releaseLock();
    await admitted.release();
  }
}

export async function outboundFetchBuffer(
  urlString: string,
  options: Omit<OutboundFetchOptions, "body"> = {},
): Promise<{ data: Buffer; mediaType: string }> {
  const maxBytes = options.maxBytes ?? DEFAULT_MAX_BYTES;
  const maxRedirects = options.maxRedirects ?? DEFAULT_BUFFER_MAX_REDIRECTS;
  let release = async () => {};
  let admitted: Awaited<ReturnType<typeof outboundFetchResponse>> | undefined;
  try {
    admitted = await outboundFetchResponse(urlString, {
      ...options,
      maxRedirects,
    });
    const { response } = admitted;
    release = admitted.release;
    if (response.status < 200 || response.status >= 300) {
      throw new OutboundFetchError(`HTTP ${response.status}`, "http");
    }
    const reader = response.body?.getReader();
    if (!reader) {
      throw new OutboundFetchError("Empty response body", "empty");
    }
    const chunks: Uint8Array[] = [];
    let total = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        throw new OutboundFetchError("Response too large", "size");
      }
      chunks.push(value);
    }
    admitted.signal.throwIfAborted();
    await admitted.verify();
    const data = Buffer.concat(chunks);
    const mediaType =
      response.headers.get("content-type")?.split(";")[0]?.trim() ??
      "application/octet-stream";
    return { data, mediaType };
  } catch (err) {
    if (
      admitted &&
      !(options.signal ?? metadataRequestScope.getStore())?.aborted &&
      !(err instanceof ProviderUnavailableError) &&
      !(admitted.signal.reason instanceof ProviderUnavailableError)
    )
      await providerRequestControls.getStore()?.failure();
    if (
      err instanceof OutboundFetchError ||
      err instanceof ProviderUnavailableError
    )
      throw err;
    throw new OutboundFetchError(
      err instanceof Error ? err.message : "Fetch failed",
      "fetch",
    );
  } finally {
    await release();
  }
}
