import { describe, it, expect } from "vitest";
import {
  detectRasterImageMediaType,
  validateImageUpload,
} from "../src/server/security/image-upload.js";
import { sanitizeReturnTo } from "../src/server/http/auth-routes.js";
import { isPrivateIp } from "../src/server/modules/auth/oidc/issuer-fetch.js";
import { usernameCandidates } from "../src/server/modules/auth/oidc/username.js";
import {
  DEFAULT_ENABLED_FEATURE_MODULES,
  FEATURE_MODULES,
  FEATURE_MODULE_IDS,
} from "../src/shared/feature-modules.js";
import { MEDIA_MODULE_IDS } from "../src/shared/media-modules.js";
import {
  ModuleDisabledError,
  ServiceUnavailableError,
} from "../src/shared/errors.js";
import {
  languageSettingsUpdateSchema,
  playbackSettingsUpdateSchema,
  privacySettingsUpdateSchema,
} from "../src/shared/settings.js";

function makePngBuffer(width: number, height: number): Buffer {
  const buf = Buffer.alloc(32);
  // PNG signature
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(buf, 0);
  // IHDR length + type
  buf.writeUInt32BE(13, 8);
  buf.write("IHDR", 12, "ascii");
  buf.writeUInt32BE(width, 16);
  buf.writeUInt32BE(height, 20);
  return buf;
}

function makeGifBuffer(width: number, height: number): Buffer {
  const buf = Buffer.alloc(16);
  buf.write("GIF89a", 0, "ascii");
  buf.writeUInt16LE(width, 6);
  buf.writeUInt16LE(height, 8);
  return buf;
}

describe("image upload validation", () => {
  it("accepts valid PNG and GIF headers and detects real media type", () => {
    const png = makePngBuffer(256, 256);
    expect(detectRasterImageMediaType(png)).toBe("image/png");
    expect(
      validateImageUpload(png, { label: "Avatar", maxBytes: 1024 * 1024 }),
    ).toEqual({
      mediaType: "image/png",
      extension: ".png",
      width: 256,
      height: 256,
    });

    const gif = makeGifBuffer(128, 128);
    expect(
      validateImageUpload(gif, { label: "Avatar", maxBytes: 1024 * 1024 }),
    ).toEqual({
      mediaType: "image/gif",
      extension: ".gif",
      width: 128,
      height: 128,
    });
  });

  it("rejects empty, spoofed SVG/HTML, oversized, and extreme-dimension images", () => {
    expect(() =>
      validateImageUpload(Buffer.alloc(0), { label: "Avatar", maxBytes: 1024 }),
    ).toThrow(/cannot be empty/i);

    const svgPayload = Buffer.from(
      "<svg xmlns='http://www.w3.org/2000/svg'><script>alert(1)</script></svg>",
    );
    expect(() =>
      validateImageUpload(svgPayload, {
        label: "Avatar",
        maxBytes: 1024 * 1024,
      }),
    ).toThrow(/valid JPEG, PNG, WebP, or GIF/i);

    const oversized = makePngBuffer(64, 64);
    expect(() =>
      validateImageUpload(oversized, { label: "Avatar", maxBytes: 16 }),
    ).toThrow(/smaller/i);

    const bombPng = makePngBuffer(12000, 12000);
    expect(() =>
      validateImageUpload(bombPng, {
        label: "Avatar",
        maxBytes: 1024 * 1024,
        maxWidth: 2048,
        maxHeight: 2048,
      }),
    ).toThrow(/2048x2048/i);
  });
});

describe("OIDC return_to sanitization", () => {
  it("allows safe relative paths and rejects external or protocol-relative URLs", () => {
    expect(sanitizeReturnTo("/")).toBe("/");
    expect(sanitizeReturnTo("/settings/account")).toBe("/settings/account");
    expect(sanitizeReturnTo("/books/dune?tab=metadata")).toBe(
      "/books/dune?tab=metadata",
    );

    expect(sanitizeReturnTo("https://evil.example.com")).toBe("/");
    expect(sanitizeReturnTo("//evil.example.com/phish")).toBe("/");
    expect(sanitizeReturnTo("/\\evil.example.com")).toBe("/");
    expect(sanitizeReturnTo("javascript:alert(1)")).toBe("/");
    expect(sanitizeReturnTo("/ok\r\nLocation: https://evil.example")).toBe("/");
  });
});

describe("OIDC SSRF IP classification", () => {
  it("blocks loopback, private, CGNAT, multicast, and IPv4-mapped IPv6 addresses", () => {
    expect(isPrivateIp("127.0.0.1")).toBe(true);
    expect(isPrivateIp("::1")).toBe(true);
    expect(isPrivateIp("::ffff:127.0.0.1")).toBe(true);
    expect(isPrivateIp("::ffff:7f00:1")).toBe(true);
    expect(isPrivateIp("10.0.0.5")).toBe(true);
    expect(isPrivateIp("172.16.4.1")).toBe(true);
    expect(isPrivateIp("192.168.1.10")).toBe(true);
    expect(isPrivateIp("100.64.0.1")).toBe(true);
    expect(isPrivateIp("224.0.0.1")).toBe(true);
    expect(isPrivateIp("fe80::1")).toBe(true);
    expect(isPrivateIp("fc00::1")).toBe(true);
    expect(isPrivateIp("ff02::1")).toBe(true);
  });

  it("permits public routable IP addresses", () => {
    expect(isPrivateIp("93.184.216.34")).toBe(false);
    expect(isPrivateIp("1.1.1.1")).toBe(false);
    expect(isPrivateIp("2606:2800:220:1:248:1893:25c8:1946")).toBe(false);
  });
});

describe("OIDC username allocation excludes reserved usernames", () => {
  it("never proposes reserved usernames like admin or settings", () => {
    const candidates = usernameCandidates({
      preferredUsername: "admin",
      email: "settings@example.com",
      subject: "sub-12345678",
    });
    expect(candidates).not.toContain("admin");
    expect(candidates).not.toContain("settings");
    expect(candidates.length).toBeGreaterThan(0);
  });
});

describe("module defaults and V1/V2 boundaries", () => {
  it("keeps TTRPG opt-in (disabled by default) and excludes unfinished Photos", () => {
    expect(FEATURE_MODULE_IDS).toContain("ttrpg");
    expect(DEFAULT_ENABLED_FEATURE_MODULES).not.toContain("ttrpg");
    expect(FEATURE_MODULES.find((m) => m.id === "ttrpg")?.optIn).toBe(true);
    expect(MEDIA_MODULE_IDS as readonly string[]).not.toContain("ttrpg");
    expect(MEDIA_MODULE_IDS as readonly string[]).not.toContain("photos");
    expect(FEATURE_MODULE_IDS as readonly string[]).not.toContain("photos");
  });
});

describe("status errors and personal settings schemas", () => {
  it("defines structured ModuleDisabledError and ServiceUnavailableError", () => {
    const disabled = new ModuleDisabledError("ttrpg");
    expect(disabled.statusCode).toBe(404);
    expect(disabled.code).toBe("MODULE_DISABLED");
    expect(disabled.details).toEqual({ moduleId: "ttrpg" });

    const unavailable = new ServiceUnavailableError();
    expect(unavailable.statusCode).toBe(503);
    expect(unavailable.code).toBe("SERVICE_UNAVAILABLE");
  });

  it("validates playback, privacy, and nullable language settings", () => {
    expect(
      playbackSettingsUpdateSchema.parse({
        progressSyncEnabled: false,
        defaultSpokenSpeed: 1.5,
        defaultVolume: 0.8,
        gaplessPlayback: true,
        autoplayNextEpisode: false,
        captionsEnabledByDefault: true,
        preferredCaptionLanguage: "en",
      }),
    ).toMatchObject({ defaultSpokenSpeed: 1.5, autoplayNextEpisode: false });

    expect(
      privacySettingsUpdateSchema.parse({
        activityVisibility: "friends",
        profileVisibility: "private",
      }),
    ).toEqual({ activityVisibility: "friends", profileVisibility: "private" });

    expect(languageSettingsUpdateSchema.parse({ locale: null })).toEqual({
      locale: null,
    });
  });
});
