import { describe, it, expect } from "vitest";
import { readFileSync, existsSync } from "node:fs";
import { resolve } from "node:path";
import { validateFontStructure } from "../src/server/modules/fonts/validation/structural.js";
import { detectFontFormat } from "../src/server/modules/fonts/validation/signatures.js";

const DEFAULT_OPTIONS = { maxFileBytes: 10 * 1024 * 1024 };

// ---------------------------------------------------------------------------
// Signature detection
// ---------------------------------------------------------------------------

describe("Font format detection", () => {
  it("rejects empty buffer", () => {
    const result = detectFontFormat(Buffer.alloc(0));
    expect(result.detected).toBe(false);
  });

  it("rejects buffer shorter than 4 bytes", () => {
    const result = detectFontFormat(Buffer.from([0x77, 0x4f]));
    expect(result.detected).toBe(false);
  });

  it("detects WOFF2 magic", () => {
    const buf = Buffer.alloc(48, 0);
    buf[0] = 0x77;
    buf[1] = 0x4f;
    buf[2] = 0x46;
    buf[3] = 0x32;
    const result = detectFontFormat(buf);
    expect(result).toEqual({ detected: true, format: "woff2" });
  });

  it("detects WOFF magic", () => {
    const buf = Buffer.alloc(48, 0);
    buf[0] = 0x77;
    buf[1] = 0x4f;
    buf[2] = 0x46;
    buf[3] = 0x46;
    const result = detectFontFormat(buf);
    expect(result).toEqual({ detected: true, format: "woff" });
  });

  it("detects TTF magic (v1.0)", () => {
    const buf = Buffer.alloc(16, 0);
    buf[0] = 0x00;
    buf[1] = 0x01;
    buf[2] = 0x00;
    buf[3] = 0x00;
    const result = detectFontFormat(buf);
    expect(result).toEqual({ detected: true, format: "ttf" });
  });

  it("detects OTF magic (OTTO)", () => {
    const buf = Buffer.from("OTTO" + "\0".repeat(12));
    const result = detectFontFormat(buf);
    expect(result).toEqual({ detected: true, format: "otf" });
  });

  it("rejects TTC collections", () => {
    const buf = Buffer.from("ttcf" + "\0".repeat(12));
    const result = detectFontFormat(buf);
    expect(result).toEqual(
      expect.objectContaining({ detected: false, rejected: true }),
    );
  });

  it("rejects unknown format", () => {
    const buf = Buffer.from("JUNK" + "\0".repeat(12));
    const result = detectFontFormat(buf);
    expect(result).toEqual({ detected: false, rejected: false });
  });
});

// ---------------------------------------------------------------------------
// Structural validation
// ---------------------------------------------------------------------------

describe("Font structural validation", () => {
  it("rejects empty buffer", () => {
    const result = validateFontStructure(Buffer.alloc(0), DEFAULT_OPTIONS);
    expect(result.ok).toBe(false);
    expect(result.reason).toMatch(/empty/);
  });

  it("rejects buffer exceeding maxFileBytes", () => {
    const big = Buffer.alloc(100);
    big[0] = 0x77;
    big[1] = 0x4f;
    big[2] = 0x46;
    big[3] = 0x32;
    const result = validateFontStructure(big, { maxFileBytes: 50 });
    expect(result.ok).toBe(false);
    expect(result.reason).toMatch(/exceeds/);
  });

  it("rejects unrecognised format", () => {
    const junk = Buffer.from("JUNKDATA" + "\0".repeat(100));
    const result = validateFontStructure(junk, DEFAULT_OPTIONS);
    expect(result.ok).toBe(false);
    expect(result.reason).toMatch(/Unrecognised|format/i);
  });

  it("rejects truncated WOFF2 header", () => {
    const buf = Buffer.alloc(10, 0);
    buf[0] = 0x77;
    buf[1] = 0x4f;
    buf[2] = 0x46;
    buf[3] = 0x32;
    const result = validateFontStructure(buf, DEFAULT_OPTIONS);
    expect(result.ok).toBe(false);
    expect(result.reason).toMatch(/truncated/i);
  });

  it("rejects SFNT with no tables", () => {
    const buf = Buffer.alloc(16, 0);
    // TTF magic
    buf[0] = 0x00;
    buf[1] = 0x01;
    buf[2] = 0x00;
    buf[3] = 0x00;
    // numTables = 0
    buf.writeUInt16BE(0, 4);
    const result = validateFontStructure(buf, DEFAULT_OPTIONS);
    expect(result.ok).toBe(false);
    expect(result.reason).toMatch(/no tables/i);
  });

  it("rejects SFNT with too many tables", () => {
    const buf = Buffer.alloc(16, 0);
    buf[0] = 0x00;
    buf[1] = 0x01;
    buf[2] = 0x00;
    buf[3] = 0x00;
    // numTables = 100 (over max 64)
    buf.writeUInt16BE(100, 4);
    const result = validateFontStructure(buf, DEFAULT_OPTIONS);
    expect(result.ok).toBe(false);
    expect(result.reason).toMatch(/maximum/i);
  });
});

// ---------------------------------------------------------------------------
// Real font file (if fixture is present)
// ---------------------------------------------------------------------------

const fixturePath = resolve(
  __dirname,
  "fixtures/conversion/Abel-Regular.ttf",
);

describe("Real font file validation", () => {
  const fixtureExists = existsSync(fixturePath);

  it.skipIf(!fixtureExists)(
    "validates Abel-Regular.ttf successfully",
    () => {
      const data = readFileSync(fixturePath);
      const result = validateFontStructure(data, DEFAULT_OPTIONS);
      expect(result.ok).toBe(true);
      expect(result.format).toBe("ttf");
    },
  );

  it.skipIf(!fixtureExists)(
    "detects Abel-Regular.ttf as TTF format",
    () => {
      const data = readFileSync(fixturePath);
      const result = detectFontFormat(data);
      expect(result).toEqual({ detected: true, format: "ttf" });
    },
  );
});
