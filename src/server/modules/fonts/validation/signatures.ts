/**
 * Font format detection from magic bytes.
 *
 * This module operates on raw bytes only. It does not parse font tables,
 * decompress data, or invoke any higher-level font API. It is intentionally
 * minimal and runs before any other processing.
 *
 * Supported formats:
 *   - woff2: bytes 0–3 = 0x77 0x4F 0x46 0x32  ("wOF2")
 *   - woff:  bytes 0–3 = 0x77 0x4F 0x46 0x46  ("wOFF")
 *   - ttf:   bytes 0–3 = 0x00 0x01 0x00 0x00 or "true"
 *   - otf:   bytes 0–3 = "OTTO" (OpenType CFF)
 *
 * Rejected formats:
 *   - ttcf: TrueType/OpenType collections — not supported in V1
 *
 * See docs/FONTS.md §1.3 for the security rationale.
 */

import type { FontFormat } from "../../../../shared/fonts.js";

/** Minimum byte length required for magic byte detection. */
const MIN_HEADER_BYTES = 4;

/** WOFF2 signature: "wOF2" */
const WOFF2_MAGIC = Buffer.from([0x77, 0x4f, 0x46, 0x32]);
/** WOFF signature: "wOFF" */
const WOFF_MAGIC = Buffer.from([0x77, 0x4f, 0x46, 0x46]);
/** TrueType sfnt version 1.0 */
const TTF_MAGIC_V1 = Buffer.from([0x00, 0x01, 0x00, 0x00]);
/** TrueType sfnt "true" (Apple) */
const TTF_MAGIC_TRUE = Buffer.from([0x74, 0x72, 0x75, 0x65]); // "true"
/** OpenType CFF "OTTO" */
const OTF_MAGIC_OTTO = Buffer.from([0x4f, 0x54, 0x54, 0x4f]); // "OTTO"
/** TrueType/OpenType Collection "ttcf" — rejected */
const TTC_MAGIC = Buffer.from([0x74, 0x74, 0x63, 0x66]); // "ttcf"

function bufferStartsWith(data: Buffer, magic: Buffer): boolean {
  if (data.length < magic.length) return false;
  for (let i = 0; i < magic.length; i++) {
    if (data[i] !== magic[i]) return false;
  }
  return true;
}

export type DetectFormatResult =
  | { detected: true; format: FontFormat }
  | { detected: false; rejected: true; reason: string }
  | { detected: false; rejected: false };

/**
 * Detect the font format from magic bytes.
 *
 * Returns:
 *   - `{ detected: true, format }` if a supported format was recognised.
 *   - `{ detected: false, rejected: true, reason }` if the format was
 *     explicitly rejected (e.g. TTC collections).
 *   - `{ detected: false, rejected: false }` if the bytes do not match any
 *     known signature (treat as unsupported).
 */
export function detectFontFormat(data: Buffer): DetectFormatResult {
  if (data.length < MIN_HEADER_BYTES) {
    return { detected: false, rejected: false };
  }

  if (bufferStartsWith(data, TTC_MAGIC)) {
    return {
      detected: false,
      rejected: true,
      reason:
        "TrueType/OpenType font collections (TTC) are not supported. Upload individual font faces instead.",
    };
  }

  if (bufferStartsWith(data, WOFF2_MAGIC)) {
    return { detected: true, format: "woff2" };
  }

  if (bufferStartsWith(data, WOFF_MAGIC)) {
    return { detected: true, format: "woff" };
  }

  if (
    bufferStartsWith(data, TTF_MAGIC_V1) ||
    bufferStartsWith(data, TTF_MAGIC_TRUE)
  ) {
    return { detected: true, format: "ttf" };
  }

  if (bufferStartsWith(data, OTF_MAGIC_OTTO)) {
    return { detected: true, format: "otf" };
  }

  return { detected: false, rejected: false };
}
