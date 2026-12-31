import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import * as dnsPromises from "node:dns/promises";
import {
  assertSafeUrl,
  outboundFetch,
  outboundFetchBuffer,
  OutboundFetchError,
} from "../src/server/modules/metadata/outbound-fetch.js";
import {
  issuerBoundFetch,
  OidcIssuerFetchError,
} from "../src/server/modules/auth/oidc/issuer-fetch.js";
import { isPrivateIp, resolveSafeUrl } from "../src/server/security/ssrf.js";

vi.mock("node:dns/promises", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:dns/promises")>();
  return {
    ...actual,
    lookup: vi.fn(actual.lookup),
  };
});

describe("outboundFetchBuffer redirects", () => {
  beforeEach(() => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        if (url === "https://93.184.216.34/track") {
          return new Response(null, {
            status: 302,
            headers: { location: "https://93.184.216.34/audio.mp3" },
          });
        }
        if (url === "https://93.184.216.34/audio.mp3") {
          return new Response(Buffer.from([0xff, 0xfb, 0x90, 0x00]), {
            status: 200,
            headers: { "content-type": "audio/mpeg" },
          });
        }
        return new Response("not found", { status: 404 });
      }),
    );
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("follows safe HTTPS redirects for buffer fetches", async () => {
    const result = await outboundFetchBuffer("https://93.184.216.34/track");
    expect(result.data.length).toBeGreaterThan(0);
    expect(result.mediaType).toBe("audio/mpeg");
  });

  it("rejects redirects when maxRedirects is zero", async () => {
    await expect(
      outboundFetchBuffer("https://93.184.216.34/track", {
        maxRedirects: 0,
      }),
    ).rejects.toMatchObject({
      code: "redirect",
    } satisfies Partial<OutboundFetchError>);
  });

  it.each([
    ["http://example.test/feed", "scheme"],
    ["https://localhost/feed", "hostname"],
    ["https://127.0.0.1/feed", "ip"],
  ])("rejects unsafe feed URL %s before fetching", async (url, code) => {
    await expect(outboundFetch(url)).rejects.toMatchObject({ code });
    expect(fetch).not.toHaveBeenCalled();
  });

  it("checks the destination of a feed redirect before following it", async () => {
    vi.mocked(fetch).mockResolvedValueOnce(
      new Response(null, {
        status: 302,
        headers: { location: "https://127.0.0.1/feed" },
      }),
    );
    await expect(
      outboundFetch("https://93.184.216.34/feed", { maxRedirects: 1 }),
    ).rejects.toMatchObject({ code: "ip" });
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["https://[::ffff:127.0.0.1]/feed", "ip"],
    ["https://[::ffff:7f00:1]/feed", "ip"],
    ["https://100.64.0.1/feed", "ip"],
    ["https://224.0.0.1/feed", "ip"],
    ["https://0.0.0.1/feed", "ip"],
    ["https://[::]/feed", "ip"],
    ["https://[fe80::1]/feed", "ip"],
    ["https://[fc00::1]/feed", "ip"],
  ])("blocks extended private/reserved IPv4 & IPv6 %s", async (url, code) => {
    await expect(assertSafeUrl(url)).rejects.toMatchObject({ code });
    expect(isPrivateIp("100.64.0.1")).toBe(true);
    expect(isPrivateIp("::ffff:7f00:1")).toBe(true);
  });

  it("pins resolved addresses for literal public IPs", async () => {
    const resolved = await resolveSafeUrl("https://93.184.216.34/feed");
    expect(resolved.resolvedAddresses).toEqual([
      { address: "93.184.216.34", family: 4 },
    ]);
  });

  it("allows private HTTP OIDC issuers only when allowPrivateIssuer is true", async () => {
    await expect(
      issuerBoundFetch(
        "http://192.168.1.10:8080/.well-known/openid-configuration",
        {
          issuerOrigin: "http://192.168.1.10:8080",
          allowPrivateIssuer: false,
        },
      ),
    ).rejects.toMatchObject({
      code: "scheme",
    } satisfies Partial<OidcIssuerFetchError>);

    const okRes = await issuerBoundFetch(
      "http://192.168.1.10:8080/.well-known/openid-configuration",
      {
        issuerOrigin: "http://192.168.1.10:8080",
        allowPrivateIssuer: true,
      },
    );
    expect(okRes.status).toBe(404);
  });

  it("enforces maxBytes on OIDC issuer responses", async () => {
    vi.mocked(fetch).mockResolvedValueOnce(
      new Response("x".repeat(2048), { status: 200 }),
    );
    const res = await issuerBoundFetch("https://93.184.216.34/jwks", {
      issuerOrigin: "https://93.184.216.34",
      allowPrivateIssuer: false,
      maxBytes: 256,
    });
    await expect(res.text()).rejects.toMatchObject({
      code: "max_bytes",
    } satisfies Partial<OidcIssuerFetchError>);
  });

  it("rejects mixed public and private DNS responses", async () => {
    vi.mocked(dnsPromises.lookup).mockResolvedValueOnce([
      { address: "93.184.216.34", family: 4 },
      { address: "127.0.0.1", family: 4 },
    ] as never);
    await expect(
      resolveSafeUrl("https://mixed-dns.example.test/feed"),
    ).rejects.toMatchObject({ code: "dns" });
  });

  it("rejects OIDC redirects that escape the configured issuer origin", async () => {
    vi.mocked(fetch).mockResolvedValueOnce(
      new Response(null, {
        status: 302,
        headers: { location: "https://evil.example.test/token" },
      }),
    );
    await expect(
      issuerBoundFetch("https://93.184.216.34/auth", {
        issuerOrigin: "https://93.184.216.34",
        allowPrivateIssuer: false,
      }),
    ).rejects.toMatchObject({
      code: "origin",
    } satisfies Partial<OidcIssuerFetchError>);
  });

  it("maps aborted OIDC requests to timeout errors", async () => {
    vi.mocked(fetch).mockRejectedValueOnce(
      Object.assign(new Error("The operation was aborted"), {
        name: "AbortError",
      }),
    );
    await expect(
      issuerBoundFetch("https://93.184.216.34/token", {
        issuerOrigin: "https://93.184.216.34",
        allowPrivateIssuer: false,
        timeoutMs: 50,
      }),
    ).rejects.toMatchObject({
      code: "timeout",
    } satisfies Partial<OidcIssuerFetchError>);
  });
});
