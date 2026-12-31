import { spawn, type ChildProcess } from "node:child_process";
import { createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import { setTimeout as delay } from "node:timers/promises";
import type { LiveTvAuthType } from "../../../../shared/live-tv-channels.js";
import {
  AppError,
  ForbiddenError,
  ServiceUnavailableError,
  ValidationError,
} from "../../../../shared/errors.js";
import { decryptConfig, encryptConfig } from "../../../security/secrets.js";
import {
  SsrfValidationError,
  pinnedFetch,
  resolveSafeUrl,
} from "../../../security/ssrf.js";
import { detectFfmpegTools } from "../../video/probe.js";

const MAX_REDIRECTS = 5;
const MAX_HLS_MANIFEST_BYTES = 2 * 1024 * 1024;
const MAX_LOGO_BYTES = 2 * 1024 * 1024;
const REMUX_IDLE_TIMEOUT_MS = 25_000;
const HLS_TOKEN_TTL_SECONDS = 120;

export interface IptvStoredAuth {
  authType: LiveTvAuthType;
  username?: string;
  secret?: string;
  headerName?: string;
}

export function encryptIptvAuth(
  encryptionSecret: string,
  auth: IptvStoredAuth,
): string | null {
  if (auth.authType === "none" || !auth.secret) return null;
  return encryptConfig(encryptionSecret, {
    authType: auth.authType,
    username: auth.username ?? "",
    secret: auth.secret,
    headerName: auth.headerName ?? "",
  });
}

export function decryptIptvAuth(
  encryptionSecret: string,
  encrypted: string | null | undefined,
): IptvStoredAuth {
  if (!encrypted) return { authType: "none" };
  try {
    const parsed = decryptConfig(encryptionSecret, encrypted);
    const authType =
      parsed.authType === "basic" ||
      parsed.authType === "bearer" ||
      parsed.authType === "header"
        ? parsed.authType
        : "none";
    return {
      authType,
      username:
        typeof parsed.username === "string" ? parsed.username : undefined,
      secret: typeof parsed.secret === "string" ? parsed.secret : undefined,
      headerName:
        typeof parsed.headerName === "string" ? parsed.headerName : undefined,
    };
  } catch {
    return { authType: "none" };
  }
}

export function buildIptvAuthHeaders(
  auth: IptvStoredAuth,
): Record<string, string> {
  if (!auth.secret || auth.authType === "none") return {};
  if (auth.authType === "basic") {
    const encoded = Buffer.from(
      `${auth.username ?? ""}:${auth.secret}`,
      "utf8",
    ).toString("base64");
    return { Authorization: `Basic ${encoded}` };
  }
  if (auth.authType === "bearer") {
    return { Authorization: `Bearer ${auth.secret}` };
  }
  if (auth.authType === "header") {
    const headerName = (auth.headerName ?? "X-API-Key").trim();
    if (
      /^[a-zA-Z0-9-]+$/.test(headerName) &&
      !/^(host|content-length|transfer-encoding)$/i.test(headerName)
    ) {
      return { [headerName]: auth.secret };
    }
  }
  return {};
}

const SENSITIVE_QUERY_KEYS =
  /([?&](?:password|pass|token|access_token|api_key|apikey|secret|auth|key|sig|signature)=)([^&#\s]+)/gi;

export function redactIptvText(input: string): string {
  if (!input) return input;
  return input
    .replace(/(https?:\/\/)([^/\s:@]+):([^/\s@]+)@/gi, "$1[REDACTED]@")
    .replace(SENSITIVE_QUERY_KEYS, "$1[REDACTED]")
    .replace(/\b(Bearer|Basic)\s+[A-Za-z0-9._~+/-]+=*/gi, "$1 [REDACTED]");
}

function isSensitiveAuthHeader(
  key: string,
  customHeaderName?: string,
): boolean {
  const lower = key.toLowerCase();
  if (
    lower === "authorization" ||
    lower === "cookie" ||
    lower === "proxy-authorization"
  ) {
    return true;
  }
  if (customHeaderName && lower === customHeaderName.toLowerCase()) {
    return true;
  }
  return false;
}

export interface ValidatedLiveFetchOptions {
  allowHttp?: boolean;
  headers?: Record<string, string>;
  customAuthHeaderName?: string;
  timeoutMs?: number;
  signal?: AbortSignal;
}

/**
 * Opens an outbound HTTP(S) resource strictly within Feylore's SSRF boundary:
 * - Every hop (initial URL + manual redirects) is DNS-resolved, checked against
 *   private/loopback/link-local/CGNAT/multicast IP blocklists, and fetched via
 *   socket-pinned `pinnedFetch` so DNS rebinding cannot occur.
 * - Cross-origin redirects automatically strip Authorization, Cookie, and custom
 *   auth headers so credentials never leak to third-party CDNs or redirect targets.
 */
export async function openValidatedLiveResource(
  targetUrl: string,
  options: ValidatedLiveFetchOptions = {},
): Promise<{ response: Response; finalUrl: string }> {
  const allowHttp = options.allowHttp ?? true;
  const timeoutMs = options.timeoutMs ?? 15_000;
  let currentUrl = targetUrl;
  let initialOrigin: string | null = null;
  let currentHeaders: Record<string, string> = {
    "User-Agent": "Feylore/1.0",
    ...(options.headers ?? {}),
  };

  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    let resolved;
    try {
      resolved = await resolveSafeUrl(currentUrl, {
        allowHttp,
        allowPrivate: false,
      });
    } catch (err) {
      if (err instanceof SsrfValidationError) {
        throw new ValidationError(
          `Blocked unsafe remote media URL (${err.code})`,
        );
      }
      throw err;
    }

    if (initialOrigin === null) {
      initialOrigin = resolved.url.origin;
    } else if (resolved.url.origin !== initialOrigin) {
      // Never forward sensitive auth headers across origin boundaries!
      const stripped: Record<string, string> = {};
      for (const [k, v] of Object.entries(currentHeaders)) {
        if (!isSensitiveAuthHeader(k, options.customAuthHeaderName)) {
          stripped[k] = v;
        }
      }
      currentHeaders = stripped;
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    const onAbort = () => controller.abort();
    options.signal?.addEventListener("abort", onAbort, { once: true });

    let response: Response;
    try {
      response = await pinnedFetch(resolved.url, resolved.resolvedAddresses, {
        method: "GET",
        headers: currentHeaders,
        signal: controller.signal,
      });
    } catch (err) {
      clearTimeout(timer);
      options.signal?.removeEventListener("abort", onAbort);
      throw new ValidationError(
        redactIptvText(
          err instanceof Error
            ? err.message
            : "Remote stream connection failed",
        ),
      );
    }
    clearTimeout(timer);
    options.signal?.removeEventListener("abort", onAbort);

    if (
      response.status >= 300 &&
      response.status < 400 &&
      response.headers.get("location")
    ) {
      try {
        await response.body?.cancel();
      } catch {
        // ignore body cancel error on redirect
      }
      if (hop === MAX_REDIRECTS) {
        throw new ValidationError("Too many stream redirects");
      }
      const location = response.headers.get("location")!;
      try {
        currentUrl = new URL(location, resolved.url).toString();
      } catch {
        throw new ValidationError("Invalid stream redirect location");
      }
      continue;
    }

    return { response, finalUrl: resolved.url.toString() };
  }

  throw new ValidationError("Too many stream redirects");
}

export async function readBoundedResponseBytes(
  response: Response,
  maxBytes: number,
): Promise<Buffer> {
  const contentLength = response.headers.get("content-length");
  if (contentLength) {
    const parsed = Number.parseInt(contentLength, 10);
    if (Number.isFinite(parsed) && parsed > maxBytes) {
      await response.body?.cancel().catch(() => undefined);
      throw new ValidationError(
        `Remote resource exceeds maximum allowed size (${maxBytes} bytes)`,
      );
    }
  }
  if (!response.body) return Buffer.alloc(0);

  const reader = response.body.getReader();
  const chunks: Buffer[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => undefined);
        throw new ValidationError(
          `Remote resource exceeds maximum allowed size (${maxBytes} bytes)`,
        );
      }
      chunks.push(Buffer.from(value));
    }
  } finally {
    reader.releaseLock();
  }
  return Buffer.concat(chunks);
}

// --- Scoped HMAC-Signed HLS Nested-Resource Tokens (Never an Open URL Proxy) ---

export interface HlsResourceTokenPayload {
  cid: string;
  pid: string;
  scope: string;
  u: string;
  exp: number;
}

export function signHlsResourceToken(
  secret: string,
  payload: Omit<HlsResourceTokenPayload, "exp"> & { ttlSeconds?: number },
): string {
  const full: HlsResourceTokenPayload = {
    cid: payload.cid,
    pid: payload.pid,
    scope: payload.scope,
    u: payload.u,
    exp:
      Math.floor(Date.now() / 1000) +
      (payload.ttlSeconds ?? HLS_TOKEN_TTL_SECONDS),
  };
  const body = Buffer.from(JSON.stringify(full), "utf8").toString("base64url");
  const sig = createHmac("sha256", `${secret}:livetv-hls-v1`)
    .update(body)
    .digest("base64url");
  return `${body}.${sig}`;
}

export function verifyHlsResourceToken(
  secret: string,
  token: string,
  expected: { channelId: string; playlistId: string; scope: string },
): HlsResourceTokenPayload {
  const dot = token.indexOf(".");
  if (dot <= 0) {
    throw new ForbiddenError("Invalid stream resource token");
  }
  const body = token.slice(0, dot);
  const sig = token.slice(dot + 1);
  const expectedSig = createHmac("sha256", `${secret}:livetv-hls-v1`)
    .update(body)
    .digest("base64url");

  const sigBuf = Buffer.from(sig);
  const expBuf = Buffer.from(expectedSig);
  if (sigBuf.length !== expBuf.length || !timingSafeEqual(sigBuf, expBuf)) {
    throw new ForbiddenError("Invalid stream resource signature");
  }

  let parsed: HlsResourceTokenPayload;
  try {
    parsed = JSON.parse(
      Buffer.from(body, "base64url").toString("utf8"),
    ) as HlsResourceTokenPayload;
  } catch {
    throw new ForbiddenError("Malformed stream resource token");
  }

  if (
    parsed.cid !== expected.channelId ||
    parsed.pid !== expected.playlistId ||
    parsed.scope !== expected.scope
  ) {
    throw new ForbiddenError("Stream resource token scope mismatch");
  }
  if (
    typeof parsed.exp !== "number" ||
    parsed.exp < Math.floor(Date.now() / 1000)
  ) {
    throw new ForbiddenError("Stream resource token expired");
  }
  if (typeof parsed.u !== "string" || !/^https?:\/\//i.test(parsed.u)) {
    throw new ValidationError("Unsupported nested stream URI scheme");
  }
  return parsed;
}

function resolveNestedHlsUri(rawUri: string, baseUrl: string): string {
  const trimmed = rawUri.trim();
  let resolved: URL;
  try {
    resolved = new URL(trimmed, baseUrl);
  } catch {
    throw new ValidationError("Malformed URI in HLS manifest");
  }
  if (resolved.protocol !== "https:" && resolved.protocol !== "http:") {
    throw new ValidationError(
      `Unsupported URI scheme in HLS manifest: ${resolved.protocol}`,
    );
  }
  return resolved.toString();
}

/**
 * Rewrites every nested URI inside an HLS master or media playlist—including
 * variant playlists, media segments, `#EXT-X-KEY` encryption keys, `#EXT-X-MAP`
 * init segments, and `#EXT-X-MEDIA` renditions—to Feylore's signed, SSRF-validated
 * proxy endpoint so the client never touches raw provider credentials and no
 * nested resource bypasses SSRF checks.
 */
export function rewriteHlsManifest(
  manifestText: string,
  baseUrl: string,
  buildProxyUrl: (resolvedTargetUrl: string) => string,
): string {
  const lines = manifestText.split(/\r?\n/);
  const rewritten = lines.map((line) => {
    const trimmed = line.trim();
    if (!trimmed) return line;

    if (trimmed.startsWith("#")) {
      // Rewrite any URI="..." attribute inside #EXT-X-KEY, #EXT-X-MAP, #EXT-X-MEDIA, etc.
      return line.replace(/URI="([^"]+)"/gi, (_match, rawUri: string) => {
        if (rawUri.startsWith("data:")) return `URI="${rawUri}"`;
        const abs = resolveNestedHlsUri(rawUri, baseUrl);
        return `URI="${buildProxyUrl(abs)}"`;
      });
    }

    const abs = resolveNestedHlsUri(trimmed, baseUrl);
    return buildProxyUrl(abs);
  });

  return rewritten.join("\n");
}

export function looksLikeHlsManifest(
  contentType: string | null,
  targetUrl: string,
  peekBytes?: Buffer,
): boolean {
  const ct = (contentType ?? "").toLowerCase();
  if (
    ct.includes("mpegurl") ||
    ct.includes("x-mpegurl") ||
    ct.includes("vnd.apple.mpegurl")
  ) {
    return true;
  }
  const pathOnly = (targetUrl.split("?")[0] ?? targetUrl).toLowerCase();
  if (pathOnly.endsWith(".m3u8") || pathOnly.endsWith(".m3u")) {
    return true;
  }
  if (peekBytes && peekBytes.subarray(0, 7).toString("utf8") === "#EXTM3U") {
    return true;
  }
  return false;
}

export { MAX_HLS_MANIFEST_BYTES };

// --- Raster-Only Logo Validation (Blocks SVG / XSS / Oversized Payloads) ---

export function detectRasterImageContentType(
  buf: Buffer,
  headerContentType: string | null,
): string | null {
  if (buf.length < 12) return null;
  // Explicitly reject SVG or XML/HTML payloads regardless of headers
  const headText = buf
    .subarray(0, 256)
    .toString("utf8")
    .trimStart()
    .toLowerCase();
  if (
    headText.startsWith("<svg") ||
    headText.startsWith("<?xml") ||
    headText.startsWith("<!doctype") ||
    headText.startsWith("<html") ||
    (headerContentType ?? "").toLowerCase().includes("svg")
  ) {
    return null;
  }
  // PNG
  if (
    buf[0] === 0x89 &&
    buf[1] === 0x50 &&
    buf[2] === 0x4e &&
    buf[3] === 0x47
  ) {
    return "image/png";
  }
  // JPEG
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return "image/jpeg";
  }
  // GIF
  if (
    buf[0] === 0x47 &&
    buf[1] === 0x49 &&
    buf[2] === 0x46 &&
    buf[3] === 0x38
  ) {
    return "image/gif";
  }
  // WEBP ("RIFF....WEBP")
  if (
    buf.subarray(0, 4).toString("ascii") === "RIFF" &&
    buf.subarray(8, 12).toString("ascii") === "WEBP"
  ) {
    return "image/webp";
  }
  // AVIF ("....ftypavif" / "ftypavis")
  if (buf.subarray(4, 8).toString("ascii") === "ftyp") {
    const brand = buf.subarray(8, 12).toString("ascii");
    if (brand === "avif" || brand === "avis" || brand === "mif1") {
      return "image/avif";
    }
  }
  return null;
}

export async function fetchValidatedRasterLogo(
  logoUrl: string,
): Promise<{ buffer: Buffer; contentType: string }> {
  const { response } = await openValidatedLiveResource(logoUrl, {
    allowHttp: true,
    timeoutMs: 8_000,
  });
  if (response.status < 200 || response.status >= 300) {
    await response.body?.cancel().catch(() => undefined);
    throw new AppError("LOGO_UPSTREAM_ERROR", "Logo unavailable", 404);
  }
  const buffer = await readBoundedResponseBytes(response, MAX_LOGO_BYTES);
  const contentType = detectRasterImageContentType(
    buffer,
    response.headers.get("content-type"),
  );
  if (!contentType) {
    throw new ValidationError("Channel logo is not a supported raster image");
  }
  return { buffer, contentType };
}

// --- Bounded On-Demand MPEG-TS -> Local HLS Remuxer (Zero FFmpeg Network Access) ---

export interface ActiveLiveRemuxSession {
  sessionKey: string;
  sessionId: string;
  channelId: string;
  playlistId: string;
  ownerScope: string;
  tempDir: string;
  process: ChildProcess;
  abortUpstream: AbortController;
  startedAt: number;
  lastAccessedAt: number;
}

export function buildSafePipeRemuxFfmpegArgs(outDir: string): string[] {
  return [
    "-hide_banner",
    "-loglevel",
    "error",
    // Strictly restrict FFmpeg protocols to stdin pipe and local segment files:
    // FFmpeg CANNOT make any DNS, HTTP, HTTPS, TCP, UDP, or arbitrary file reads!
    "-protocol_whitelist",
    "pipe,file",
    "-f",
    "mpegts",
    "-i",
    "pipe:0",
    "-map",
    "0:v:0?",
    "-map",
    "0:a:0?",
    "-c:v",
    "copy",
    "-c:a",
    "aac",
    "-ac",
    "2",
    "-b:a",
    "160k",
    "-f",
    "hls",
    "-hls_time",
    "2",
    "-hls_list_size",
    "8",
    "-hls_flags",
    "delete_segments+append_list+independent_segments",
    "-hls_segment_filename",
    path.join(outDir, "seg_%05d.ts"),
    path.join(outDir, "index.m3u8"),
  ];
}

export class LiveMpegTsRemuxManager {
  private sessions = new Map<string, ActiveLiveRemuxSession>();
  private sessionsById = new Map<string, ActiveLiveRemuxSession>();
  private starting = new Map<string, Promise<ActiveLiveRemuxSession>>();
  private sweepTimer: ReturnType<typeof setInterval> | null = null;

  private ensureSweepTimer() {
    if (this.sweepTimer) return;
    this.sweepTimer = setInterval(() => {
      void this.reapIdleSessions();
    }, 10_000);
    this.sweepTimer.unref();
  }

  getActiveSessionCount(): number {
    return this.sessions.size;
  }

  getActiveConnectionsForPlaylist(playlistId: string): number {
    let count = 0;
    for (const s of this.sessions.values()) {
      if (s.playlistId === playlistId) count++;
    }
    return count;
  }

  async acquireOrReuseSession(input: {
    channelId: string;
    playlistId: string;
    ownerScope: string;
    streamUrl: string;
    authHeaders: Record<string, string>;
    customAuthHeaderName?: string;
    maxConnections: number;
  }): Promise<ActiveLiveRemuxSession> {
    const sessionKey = `${input.playlistId}:${input.ownerScope}:${input.channelId}`;
    const existing = this.sessions.get(sessionKey);
    if (existing && existing.process.exitCode === null) {
      existing.lastAccessedAt = Date.now();
      return existing;
    }
    if (existing) {
      await this.terminateSession(existing);
    }

    const pending = this.starting.get(sessionKey);
    if (pending) return pending;

    const activeOnPlaylist = this.getActiveConnectionsForPlaylist(
      input.playlistId,
    );
    if (activeOnPlaylist >= input.maxConnections) {
      throw new ServiceUnavailableError(
        `IPTV source connection limit reached (${input.maxConnections} active stream(s))`,
      );
    }

    const promise = this.startNewSession(sessionKey, input).finally(() => {
      this.starting.delete(sessionKey);
    });
    this.starting.set(sessionKey, promise);
    return promise;
  }

  private async startNewSession(
    sessionKey: string,
    input: {
      channelId: string;
      playlistId: string;
      ownerScope: string;
      streamUrl: string;
      authHeaders: Record<string, string>;
      customAuthHeaderName?: string;
    },
  ): Promise<ActiveLiveRemuxSession> {
    const tools = await detectFfmpegTools();
    if (!tools.ffmpegAvailable || !tools.ffmpegPath) {
      throw new ServiceUnavailableError(
        "FFmpeg is required to remux MPEG-TS live streams, and is not available on this server",
      );
    }

    const abortUpstream = new AbortController();
    const { response } = await openValidatedLiveResource(input.streamUrl, {
      allowHttp: true,
      headers: input.authHeaders,
      customAuthHeaderName: input.customAuthHeaderName,
      timeoutMs: 12_000,
      signal: abortUpstream.signal,
    });

    if (response.status < 200 || response.status >= 300 || !response.body) {
      abortUpstream.abort();
      await response.body?.cancel().catch(() => undefined);
      throw new ServiceUnavailableError(
        `Upstream live stream returned HTTP ${response.status}`,
      );
    }

    const sessionId = randomUUID();
    const tempDir = await fs.mkdtemp(
      path.join(os.tmpdir(), `feylore-livets-${sessionId}-`),
    );

    const args = buildSafePipeRemuxFfmpegArgs(tempDir);
    const child = spawn(tools.ffmpegPath, args, {
      stdio: ["pipe", "ignore", "pipe"],
      windowsHide: true,
    });

    const nodeStream = Readable.fromWeb(
      response.body as import("node:stream/web").ReadableStream<Uint8Array>,
    );
    nodeStream.on("error", () => {
      try {
        child.stdin?.destroy();
      } catch {
        // ignore
      }
    });
    child.stdin?.on("error", () => {
      abortUpstream.abort();
    });
    nodeStream.pipe(child.stdin!);

    const session: ActiveLiveRemuxSession = {
      sessionKey,
      sessionId,
      channelId: input.channelId,
      playlistId: input.playlistId,
      ownerScope: input.ownerScope,
      tempDir,
      process: child,
      abortUpstream,
      startedAt: Date.now(),
      lastAccessedAt: Date.now(),
    };

    this.sessions.set(sessionKey, session);
    this.sessionsById.set(sessionId, session);
    this.ensureSweepTimer();

    // Wait briefly for index.m3u8 to appear
    const manifestPath = path.join(tempDir, "index.m3u8");
    const deadline = Date.now() + 8_000;
    while (Date.now() < deadline) {
      if (child.exitCode !== null) {
        await this.terminateSession(session);
        throw new ServiceUnavailableError(
          "Live MPEG-TS stream terminated before producing playable HLS segments",
        );
      }
      try {
        await fs.access(manifestPath);
        return session;
      } catch {
        await delay(150);
      }
    }

    return session;
  }

  getSessionForAuthorizedViewer(
    sessionId: string,
    expected: { channelId: string; ownerScope: string },
  ): ActiveLiveRemuxSession {
    const session = this.sessionsById.get(sessionId);
    if (
      !session ||
      session.channelId !== expected.channelId ||
      session.ownerScope !== expected.ownerScope
    ) {
      throw new ForbiddenError("Live remux session not found or unauthorized");
    }
    session.lastAccessedAt = Date.now();
    return session;
  }

  async terminateSession(session: ActiveLiveRemuxSession): Promise<void> {
    this.sessions.delete(session.sessionKey);
    this.sessionsById.delete(session.sessionId);
    try {
      session.abortUpstream.abort();
    } catch {
      // ignore
    }
    if (session.process.exitCode === null) {
      try {
        session.process.kill("SIGKILL");
      } catch {
        // ignore
      }
    }
    await fs
      .rm(session.tempDir, { recursive: true, force: true })
      .catch(() => undefined);

    if (this.sessions.size === 0 && this.sweepTimer) {
      clearInterval(this.sweepTimer);
      this.sweepTimer = null;
    }
  }

  async reapIdleSessions(maxIdleMs = REMUX_IDLE_TIMEOUT_MS): Promise<number> {
    const cutoff = Date.now() - maxIdleMs;
    const stale: ActiveLiveRemuxSession[] = [];
    for (const session of this.sessions.values()) {
      if (
        session.lastAccessedAt < cutoff ||
        session.process.exitCode !== null
      ) {
        stale.push(session);
      }
    }
    for (const session of stale) {
      await this.terminateSession(session);
    }
    return stale.length;
  }

  async closeAll(): Promise<void> {
    if (this.sweepTimer) {
      clearInterval(this.sweepTimer);
      this.sweepTimer = null;
    }
    const all = Array.from(this.sessions.values());
    await Promise.all(all.map((s) => this.terminateSession(s)));
  }
}
