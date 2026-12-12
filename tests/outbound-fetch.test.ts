import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import {
  outboundFetch,
  outboundFetchBuffer,
  OutboundFetchError,
} from "../src/server/modules/metadata/outbound-fetch.js";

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
});
