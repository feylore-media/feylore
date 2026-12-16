import { ValidationError } from "../../../shared/errors.js";

export const MAX_SHELF_ARTWORK_BYTES = 10 * 1024 * 1024;
const MAX_DIMENSION = 8192;
const MAX_PIXELS = 50_000_000;

export interface ValidShelfArtwork {
  mediaType: "image/jpeg" | "image/png" | "image/webp";
  extension: ".jpg" | ".png" | ".webp";
  width: number;
  height: number;
}

function jpegDimensions(data: Buffer): [number, number] | null {
  if (data.length < 4 || data[0] !== 0xff || data[1] !== 0xd8) return null;
  let offset = 2;
  while (offset + 4 <= data.length) {
    if (data[offset] !== 0xff) return null;
    while (offset < data.length && data[offset] === 0xff) offset++;
    const marker = data[offset++];
    if (marker === undefined || marker === 0xd9 || marker === 0xda) return null;
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) continue;
    if (offset + 2 > data.length) return null;
    const length = data.readUInt16BE(offset);
    if (length < 2 || offset + length > data.length) return null;
    if (
      [
        0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce,
        0xcf,
      ].includes(marker)
    ) {
      if (length < 7) return null;
      return [data.readUInt16BE(offset + 5), data.readUInt16BE(offset + 3)];
    }
    offset += length;
  }
  return null;
}

function webpDimensions(data: Buffer): [number, number] | null {
  if (
    data.length < 25 ||
    data.toString("ascii", 0, 4) !== "RIFF" ||
    data.toString("ascii", 8, 12) !== "WEBP"
  )
    return null;
  const chunk = data.toString("ascii", 12, 16);
  if (chunk === "VP8X" && data.length >= 30) {
    const width = 1 + data[24]! + (data[25]! << 8) + (data[26]! << 16);
    const height = 1 + data[27]! + (data[28]! << 8) + (data[29]! << 16);
    return [width, height];
  }
  if (chunk === "VP8 " && data.length >= 30) {
    if (data[23] !== 0x9d || data[24] !== 0x01 || data[25] !== 0x2a)
      return null;
    return [data.readUInt16LE(26) & 0x3fff, data.readUInt16LE(28) & 0x3fff];
  }
  if (chunk === "VP8L" && data.length >= 25 && data[20] === 0x2f) {
    const width = 1 + data[21]! + ((data[22]! & 0x3f) << 8);
    const height =
      1 +
      ((data[22]! & 0xc0) >> 6) +
      (data[23]! << 2) +
      ((data[24]! & 0x0f) << 10);
    return [width, height];
  }
  return null;
}

export function validateShelfArtwork(
  data: Buffer,
  declaredType: string,
): ValidShelfArtwork {
  if (!data.length || data.length > MAX_SHELF_ARTWORK_BYTES) {
    throw new ValidationError("Shelf artwork must be 10 MB or smaller");
  }
  let mediaType: ValidShelfArtwork["mediaType"] | null = null;
  let dimensions: [number, number] | null = null;
  if (
    data.length >= 24 &&
    data
      .subarray(0, 8)
      .equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])) &&
    data.toString("ascii", 12, 16) === "IHDR"
  ) {
    mediaType = "image/png";
    dimensions = [data.readUInt32BE(16), data.readUInt32BE(20)];
  } else if ((dimensions = jpegDimensions(data))) {
    mediaType = "image/jpeg";
  } else if ((dimensions = webpDimensions(data))) {
    mediaType = "image/webp";
  }
  if (!mediaType || mediaType !== declaredType) {
    throw new ValidationError(
      "Shelf artwork must be a valid JPEG, PNG, or WebP image",
    );
  }
  const [width, height] = dimensions!;
  if (
    width < 1 ||
    height < 1 ||
    width > MAX_DIMENSION ||
    height > MAX_DIMENSION ||
    width * height > MAX_PIXELS
  ) {
    throw new ValidationError("Shelf artwork dimensions are too large");
  }
  return {
    mediaType,
    extension:
      mediaType === "image/jpeg"
        ? ".jpg"
        : mediaType === "image/png"
          ? ".png"
          : ".webp",
    width,
    height,
  };
}
