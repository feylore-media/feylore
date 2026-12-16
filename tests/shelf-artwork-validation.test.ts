import { describe, expect, it } from "vitest";
import {
  MAX_SHELF_ARTWORK_BYTES,
  validateShelfArtwork,
} from "../src/server/modules/shelves/artwork-validation.js";

const PNG_1X1 = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+j5yQAAAAASUVORK5CYII=",
  "base64",
);

describe("Shelf artwork validation", () => {
  it("accepts supported image signatures and reports dimensions", () => {
    expect(validateShelfArtwork(PNG_1X1, "image/png")).toMatchObject({
      mediaType: "image/png",
      extension: ".png",
      width: 1,
      height: 1,
    });

    const jpeg = Buffer.from([
      0xff, 0xd8, 0xff, 0xc0, 0x00, 0x11, 0x08, 0x00, 0x01, 0x00, 0x01, 0x03,
      0x01, 0x11, 0x00, 0x02, 0x11, 0x00, 0x03, 0x11, 0x00,
    ]);
    expect(validateShelfArtwork(jpeg, "image/jpeg")).toMatchObject({
      mediaType: "image/jpeg",
      extension: ".jpg",
      width: 1,
      height: 1,
    });

    const webp = Buffer.alloc(30);
    webp.write("RIFF", 0, "ascii");
    webp.write("WEBP", 8, "ascii");
    webp.write("VP8X", 12, "ascii");
    expect(validateShelfArtwork(webp, "image/webp")).toMatchObject({
      mediaType: "image/webp",
      extension: ".webp",
      width: 1,
      height: 1,
    });
  });

  it("rejects mismatched, malformed, oversized and excessive-dimension uploads", () => {
    expect(() => validateShelfArtwork(PNG_1X1, "image/jpeg")).toThrow();
    expect(() =>
      validateShelfArtwork(Buffer.from("not an image"), "image/png"),
    ).toThrow();
    expect(() =>
      validateShelfArtwork(
        Buffer.alloc(MAX_SHELF_ARTWORK_BYTES + 1),
        "image/png",
      ),
    ).toThrow();

    const huge = Buffer.from(PNG_1X1);
    huge.writeUInt32BE(9000, 16);
    expect(() => validateShelfArtwork(huge, "image/png")).toThrow(
      "Shelf artwork dimensions are too large",
    );
  });
});
