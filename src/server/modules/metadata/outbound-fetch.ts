import { AsyncLocalStorage } from "node:async_hooks";
import {
  providerRequestControls,
  ProviderUnavailableError,
} from "./provider-infrastructure.js";
import {
  pinnedFetch,
  resolveSafeUrl,
  SsrfValidationError,
} from "../../security/ssrf.js";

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

export async function assertSafeUrl(urlString: string): Promise<URL> {
  try {
    const { url } = await resolveSafeUrl(urlString);
    return url;
  } catch (err) {
    if (err instanceof SsrfValidationError) {
      throw new OutboundFetchError(err.message, err.code);
    }
    throw err;
  }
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
  finalUrl: string;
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
  let initialOrigin: string | null = null;
  let activeHeaders = options.headers ? { ...options.headers } : undefined;
  let redirectsFollowed = 0;

  try {
    for (;;) {
      signal.throwIfAborted();
      let url: URL;
      let resolvedAddresses;
      try {
        ({ url, resolvedAddresses } = await resolveSafeUrl(currentUrl));
      } catch (err) {
        if (err instanceof SsrfValidationError) {
          throw new OutboundFetchError(err.message, err.code);
        }
        throw err;
      }
      if (initialOrigin === null) {
        initialOrigin = url.origin;
      } else if (url.origin !== initialOrigin && activeHeaders) {
        // Never forward credentials across unrelated redirect origins.
        const stripped: Record<string, string> = {};
        for (const [k, v] of Object.entries(activeHeaders)) {
          const lower = k.toLowerCase();
          if (
            lower === "authorization" ||
            lower === "cookie" ||
            lower === "proxy-authorization"
          ) {
            continue;
          }
          stripped[k] = v;
        }
        activeHeaders = stripped;
      }
      const controls = providerRequestControls.getStore();
      const admission = await controls?.acquire(signal);
      const requestSignal = admission?.signal ?? signal;
      const release = admission?.release ?? (async () => {});
      let received = false;
      try {
        const response = await pinnedFetch(url, resolvedAddresses, {
          method: options.method ?? "GET",
          headers: activeHeaders,
          body: options.body,
          signal: requestSignal,
        });
        received = true;
        await admission?.verify();
        await controls?.observe(response.status, response.headers);
        if (
          response.status >= 300 &&
          response.status < 400 &&
          response.status !== 304
        ) {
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
          finalUrl: url.href,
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
): Promise<{
  status: number;
  body: string;
  headers: Headers;
  finalUrl?: string;
}> {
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
    return {
      status: response.status,
      body,
      headers: response.headers,
      finalUrl: admitted.finalUrl,
    };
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
