import { ValidationError } from "../../shared/errors.js";

export type SafeRasterImageMediaType =
  "image/jpeg" | "image/png" | "image/webp" | "image/gif";

export interface ValidatedImageUpload {
  mediaType: SafeRasterImageMediaType;
  extension: ".jpg" | ".png" | ".webp" | ".gif";
  width: number;
  height: number;
}

export interface ValidateImageUploadOptions {
  label: string;
  maxBytes: number;
  maxWidth?: number;
  maxHeight?: number;
  allowedMediaTypes?: ReadonlySet<SafeRasterImageMediaType>;
}

const DEFAULT_ALLOWED_TYPES: ReadonlySet<SafeRasterImageMediaType> = new Set([
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/gif",
]);

const DEFAULT_MAX_DIMENSION = 4096;

export function detectRasterImageMediaType(
  data: Buffer,
): SafeRasterImageMediaType | null {
  if (data.length < 12) return null;

  // JPEG: FF D8 FF
  if (data[0] === 0xff && data[1] === 0xd8 && data[2] === 0xff) {
    return "image/jpeg";
  }

  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    data[0] === 0x89 &&
    data[1] === 0x50 &&
    data[2] === 0x4e &&
    data[3] === 0x47 &&
    data[4] === 0x0d &&
    data[5] === 0x0a &&
    data[6] === 0x1a &&
    data[7] === 0x0a
  ) {
    return "image/png";
  }

  // WebP: RIFF....WEBP
  if (
    data.toString("ascii", 0, 4) === "RIFF" &&
    data.toString("ascii", 8, 12) === "WEBP"
  ) {
    return "image/webp";
  }

  // GIF: GIF87a or GIF89a
  const gifSig = data.toString("ascii", 0, 6);
  if (gifSig === "GIF87a" || gifSig === "GIF89a") {
    return "image/gif";
  }

  return null;
}

function readPngDimensions(
  data: Buffer,
): { width: number; height: number } | null {
  if (data.length < 24) return null;
  if (data.toString("ascii", 12, 16) !== "IHDR") return null;
  const width = data.readUInt32BE(16);
  const height = data.readUInt32BE(20);
  return width > 0 && height > 0 ? { width, height } : null;
}

function readGifDimensions(
  data: Buffer,
): { width: number; height: number } | null {
  if (data.length < 10) return null;
  const width = data.readUInt16LE(6);
  const height = data.readUInt16LE(8);
  return width > 0 && height > 0 ? { width, height } : null;
}

function readJpegDimensions(
  data: Buffer,
): { width: number; height: number } | null {
  let offset = 2;
  while (offset + 4 <= data.length) {
    if (data[offset] !== 0xff) return null;
    while (offset < data.length && data[offset] === 0xff) offset++;
    if (offset >= data.length) return null;
    const marker = data[offset++]!;
    // Standalone markers without length
    if (
      marker === 0xd8 ||
      marker === 0xd9 ||
      marker === 0x01 ||
      (marker >= 0xd0 && marker <= 0xd7)
    ) {
      continue;
    }
    if (offset + 2 > data.length) return null;
    const length = data.readUInt16BE(offset);
    if (length < 2 || offset + length > data.length) return null;
    // Start of Frame markers (excluding DHT 0xC4, JPG 0xC8, DAC 0xCC)
    const isSof =
      marker >= 0xc0 &&
      marker <= 0xcf &&
      marker !== 0xc4 &&
      marker !== 0xc8 &&
      marker !== 0xcc;
    if (isSof) {
      if (length < 7 || offset + 7 > data.length) return null;
      const height = data.readUInt16BE(offset + 3);
      const width = data.readUInt16BE(offset + 5);
      return width > 0 && height > 0 ? { width, height } : null;
    }
    offset += length;
  }
  return null;
}

function readWebpDimensions(
  data: Buffer,
): { width: number; height: number } | null {
  if (data.length < 30) return null;
  const chunkType = data.toString("ascii", 12, 16);
  if (chunkType === "VP8X") {
    const width = 1 + (data[24]! | (data[25]! << 8) | (data[26]! << 16));
    const height = 1 + (data[27]! | (data[28]! << 8) | (data[29]! << 16));
    return width > 0 && height > 0 ? { width, height } : null;
  }
  if (chunkType === "VP8 ") {
    if (data[23] !== 0x9d || data[24] !== 0x01 || data[25] !== 0x2a) {
      return null;
    }
    const width = data.readUInt16LE(26) & 0x3fff;
    const height = data.readUInt16LE(28) & 0x3fff;
    return width > 0 && height > 0 ? { width, height } : null;
  }
  if (chunkType === "VP8L") {
    if (data[20] !== 0x2f) return null;
    const bits = data.readUInt32LE(21);
    const width = (bits & 0x3fff) + 1;
    const height = ((bits >> 14) & 0x3fff) + 1;
    return width > 0 && height > 0 ? { width, height } : null;
  }
  return null;
}

export function readRasterImageDimensions(
  data: Buffer,
  mediaType: SafeRasterImageMediaType,
): { width: number; height: number } | null {
  switch (mediaType) {
    case "image/png":
      return readPngDimensions(data);
    case "image/gif":
      return readGifDimensions(data);
    case "image/jpeg":
      return readJpegDimensions(data);
    case "image/webp":
      return readWebpDimensions(data);
  }
}

export function extensionForRasterImage(
  mediaType: SafeRasterImageMediaType,
): ".jpg" | ".png" | ".webp" | ".gif" {
  switch (mediaType) {
    case "image/jpeg":
      return ".jpg";
    case "image/png":
      return ".png";
    case "image/webp":
      return ".webp";
    case "image/gif":
      return ".gif";
  }
}

export function validateImageUpload(
  data: Buffer,
  options: ValidateImageUploadOptions,
): ValidatedImageUpload {
  const {
    label,
    maxBytes,
    maxWidth = DEFAULT_MAX_DIMENSION,
    maxHeight = DEFAULT_MAX_DIMENSION,
    allowedMediaTypes = DEFAULT_ALLOWED_TYPES,
  } = options;

  if (!data || data.length === 0) {
    throw new ValidationError(`${label} file cannot be empty`);
  }
  if (data.length > maxBytes) {
    const mb = Math.round((maxBytes / (1024 * 1024)) * 10) / 10;
    throw new ValidationError(`${label} must be ${mb} MB or smaller`);
  }

  const detected = detectRasterImageMediaType(data);
  if (!detected || !allowedMediaTypes.has(detected)) {
    throw new ValidationError(
      `${label} must be a valid JPEG, PNG, WebP, or GIF image`,
    );
  }

  const dimensions = readRasterImageDimensions(data, detected);
  if (!dimensions) {
    throw new ValidationError(`${label} image header is invalid or corrupted`);
  }
  if (dimensions.width > maxWidth || dimensions.height > maxHeight) {
    throw new ValidationError(
      `${label} dimensions must be ${maxWidth}x${maxHeight} pixels or smaller`,
    );
  }

  return {
    mediaType: detected,
    extension: extensionForRasterImage(detected),
    width: dimensions.width,
    height: dimensions.height,
  };
}

function stripJpegMetadata(data: Buffer): Buffer {
  if (data.length < 4 || data[0] !== 0xff || data[1] !== 0xd8) return data;
  const parts: Buffer[] = [data.subarray(0, 2)];
  let offset = 2;
  while (offset + 2 <= data.length) {
    if (data[offset] !== 0xff) {
      parts.push(data.subarray(offset));
      break;
    }
    const markerStart = offset;
    while (offset < data.length && data[offset] === 0xff) offset++;
    if (offset >= data.length) {
      parts.push(data.subarray(markerStart));
      break;
    }
    const marker = data[offset++]!;
    // Start of Scan (0xDA) or End of Image (0xD9): copy remainder verbatim
    if (marker === 0xda || marker === 0xd9) {
      parts.push(data.subarray(markerStart));
      break;
    }
    // Standalone markers without length
    if (
      marker === 0xd8 ||
      marker === 0x01 ||
      (marker >= 0xd0 && marker <= 0xd7)
    ) {
      parts.push(data.subarray(markerStart, offset));
      continue;
    }
    if (offset + 2 > data.length) {
      parts.push(data.subarray(markerStart));
      break;
    }
    const length = data.readUInt16BE(offset);
    if (length < 2 || offset + length > data.length) {
      parts.push(data.subarray(markerStart));
      break;
    }
    const segmentEnd = offset + length;
    // Strip APP1..APP15 (EXIF/XMP/IPTC/ICC) and COM (0xFE) comments; keep APP0 (JFIF)
    const isMetadataMarker =
      (marker >= 0xe1 && marker <= 0xef) || marker === 0xfe;
    if (!isMetadataMarker) {
      parts.push(data.subarray(markerStart, segmentEnd));
    }
    offset = segmentEnd;
  }
  return Buffer.concat(parts);
}

const PNG_METADATA_CHUNKS = new Set(["eXIf", "tEXt", "iTXt", "zTXt", "tIME"]);

function stripPngMetadata(data: Buffer): Buffer {
  if (data.length < 8) return data;
  const parts: Buffer[] = [data.subarray(0, 8)];
  let offset = 8;
  while (offset + 12 <= data.length) {
    const length = data.readUInt32BE(offset);
    const chunkType = data.toString("ascii", offset + 4, offset + 8);
    const chunkEnd = offset + 12 + length;
    if (chunkEnd > data.length) {
      parts.push(data.subarray(offset));
      break;
    }
    if (!PNG_METADATA_CHUNKS.has(chunkType)) {
      parts.push(data.subarray(offset, chunkEnd));
    }
    offset = chunkEnd;
  }
  return Buffer.concat(parts);
}

function stripWebpMetadata(data: Buffer): Buffer {
  if (data.length < 12) return data;
  const chunks: Buffer[] = [];
  let offset = 12;
  let stripped = false;
  while (offset + 8 <= data.length) {
    const fourCc = data.toString("ascii", offset, offset + 4);
    const size = data.readUInt32LE(offset + 4);
    const paddedSize = size + (size % 2);
    const chunkEnd = offset + 8 + paddedSize;
    if (chunkEnd > data.length) {
      chunks.push(data.subarray(offset));
      break;
    }
    if (fourCc === "EXIF" || fourCc === "XMP ") {
      stripped = true;
    } else if (fourCc === "VP8X" && size >= 10) {
      const copy = Buffer.from(data.subarray(offset, chunkEnd));
      // Clear EXIF (0x08) and XMP (0x04) flags in VP8X payload byte 0
      copy[8] = copy[8]! & ~0x0c;
      chunks.push(copy);
    } else {
      chunks.push(data.subarray(offset, chunkEnd));
    }
    offset = chunkEnd;
  }
  if (!stripped) return data;
  const body = Buffer.concat(chunks);
  const header = Buffer.alloc(12);
  header.write("RIFF", 0, "ascii");
  header.writeUInt32LE(4 + body.length, 4);
  header.write("WEBP", 8, "ascii");
  return Buffer.concat([header, body]);
}

/**
 * Authoritatively strips EXIF, XMP, and text/comment metadata chunks from
 * validated raster image uploads (JPEG, PNG, WebP) on the server before storage.
 */
export function stripRasterImageMetadata(
  data: Buffer,
  mediaType: SafeRasterImageMediaType,
): Buffer {
  switch (mediaType) {
    case "image/jpeg":
      return stripJpegMetadata(data);
    case "image/png":
      return stripPngMetadata(data);
    case "image/webp":
      return stripWebpMetadata(data);
    case "image/gif":
      return data;
  }
}
