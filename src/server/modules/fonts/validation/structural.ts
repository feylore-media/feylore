/**
 * Structural font validation — security layer.
 *
 * This layer operates on raw bytes only. It does not decompress WOFF2 data,
 * parse WOFF2 transform blocks, or invoke fontkit. It is intentionally minimal
 * and fast. Its job is to catch file-bomb and gross structural violations before
 * the font is stored or passed to any higher-level parser.
 *
 * Resource caps (all configurable via policy, with absolute maximums enforced
 * here):
 *   - Input size: from policy maxFileBytes; this layer enforces its own hard
 *     ceiling of 50 MiB as a belt-and-suspenders guard.
 *   - Table count: 64 tables maximum (SFNT/WOFF).
 *   - Decompressed size (WOFF2): 32 MiB maximum.
 *
 * See docs/FONTS.md §1.3 for the full security rationale.
 */

import { detectFontFormat } from "./signatures.js";
import type { FontFormat } from "../../../../shared/fonts.js";

/** Hard ceiling on accepted input size (50 MiB). Policy limit is applied first. */
const HARD_MAX_INPUT_BYTES = 50 * 1024 * 1024;

/** Maximum number of table directory entries in an SFNT or WOFF font. */
const MAX_SFNT_TABLES = 64;

/** Maximum declared decompressed size from WOFF2 header (32 MiB). */
const MAX_WOFF2_DECOMPRESSED_BYTES = 32 * 1024 * 1024;

/** Required tables for a valid SFNT font. Checked against directory entries only. */
const REQUIRED_SFNT_TABLES = new Set([
  "cmap",
  "head",
  "hhea",
  "hmtx",
  "maxp",
  "name",
  "OS/2",
]);

export interface StructuralValidationOptions {
  /** Maximum allowed file size in bytes. Must be ≤ HARD_MAX_INPUT_BYTES. */
  maxFileBytes: number;
}

export interface StructuralValidationResult {
  ok: boolean;
  format?: FontFormat;
  reason?: string;
}

/**
 * Validate the structural integrity of a font file.
 *
 * Returns `{ ok: true, format }` if the file passes all checks.
 * Returns `{ ok: false, reason }` if any check fails.
 */
export function validateFontStructure(
  data: Buffer,
  options: StructuralValidationOptions,
): StructuralValidationResult {
  const maxBytes = Math.min(options.maxFileBytes, HARD_MAX_INPUT_BYTES);

  // 1. Size check
  if (data.length === 0) {
    return { ok: false, reason: "Font file is empty." };
  }
  if (data.length > maxBytes) {
    return {
      ok: false,
      reason: `Font file exceeds the maximum allowed size of ${maxBytes} bytes (received ${data.length} bytes).`,
    };
  }

  // 2. Format detection from magic bytes
  const detection = detectFontFormat(data);
  if (!detection.detected) {
    if (detection.rejected) {
      return { ok: false, reason: detection.reason };
    }
    return {
      ok: false,
      reason:
        "Unrecognised font format. Supported formats: WOFF2, WOFF, TTF, OTF.",
    };
  }

  const { format } = detection;

  // 3. Format-specific structural checks
  switch (format) {
    case "woff2":
      return validateWoff2(data, format);
    case "woff":
      return validateWoff(data, format);
    case "ttf":
    case "otf":
      return validateSfnt(data, format);
    default: {
      // TypeScript exhaustiveness guard
      const _exhaustive: never = format;
      return {
        ok: false,
        reason: `Internal error: unhandled format ${_exhaustive as string}.`,
      };
    }
  }
}

// ---------------------------------------------------------------------------
// SFNT validation (TTF / OTF)
// ---------------------------------------------------------------------------

/**
 * Parse and validate the SFNT table directory.
 *
 * SFNT offset table layout (bytes 0–11):
 *   sfVersion    uint32   (already verified by magic bytes)
 *   numTables    uint16
 *   searchRange  uint16
 *   entrySelector uint16
 *   rangeShift   uint16
 *
 * Each table record (16 bytes):
 *   tag      4 bytes ASCII
 *   checkSum uint32
 *   offset   uint32
 *   length   uint32
 */
function validateSfnt(
  data: Buffer,
  format: FontFormat,
): StructuralValidationResult {
  const OFFSET_TABLE_SIZE = 12;
  const TABLE_RECORD_SIZE = 16;

  if (data.length < OFFSET_TABLE_SIZE) {
    return { ok: false, reason: "SFNT offset table is truncated." };
  }

  const numTables = data.readUInt16BE(4);

  if (numTables === 0) {
    return { ok: false, reason: "SFNT font contains no tables." };
  }
  if (numTables > MAX_SFNT_TABLES) {
    return {
      ok: false,
      reason: `SFNT font declares ${numTables} tables; maximum allowed is ${MAX_SFNT_TABLES}.`,
    };
  }

  const directorySize = OFFSET_TABLE_SIZE + numTables * TABLE_RECORD_SIZE;
  if (data.length < directorySize) {
    return {
      ok: false,
      reason: "SFNT table directory is truncated (file shorter than declared).",
    };
  }

  const presentTags = new Set<string>();

  for (let i = 0; i < numTables; i++) {
    const recordOffset = OFFSET_TABLE_SIZE + i * TABLE_RECORD_SIZE;
    const tag = data
      .slice(recordOffset, recordOffset + 4)
      .toString("ascii")
      .replace(/\0/g, "");
    const tableOffset = data.readUInt32BE(recordOffset + 8);
    const tableLength = data.readUInt32BE(recordOffset + 12);

    // Verify table bounds lie within the file
    if (tableOffset > data.length || tableLength > data.length - tableOffset) {
      return {
        ok: false,
        reason: `SFNT table "${tag}" declares offset ${tableOffset} and length ${tableLength}, which exceeds the file size of ${data.length} bytes.`,
      };
    }

    presentTags.add(tag);
  }

  // Check required tables are declared
  for (const required of REQUIRED_SFNT_TABLES) {
    if (!presentTags.has(required)) {
      return {
        ok: false,
        reason: `SFNT font is missing required table "${required}".`,
      };
    }
  }

  return { ok: true, format };
}

// ---------------------------------------------------------------------------
// WOFF validation
// ---------------------------------------------------------------------------

/**
 * Parse and validate the WOFF table directory.
 *
 * WOFF header layout (bytes 0–47):
 *   signature    uint32   (already verified)
 *   flavor       uint32
 *   length       uint32
 *   numTables    uint16
 *   reserved     uint16
 *   totalSfntSize uint32
 *   majorVersion uint16
 *   minorVersion uint16
 *   metaOffset   uint32
 *   metaLength   uint32
 *   metaOrigLength uint32
 *   privOffset   uint32
 *   privLength   uint32
 *
 * Each table directory entry (20 bytes):
 *   tag          4 bytes ASCII
 *   offset       uint32
 *   compLength   uint32
 *   origLength   uint32
 *   origChecksum uint32
 */
function validateWoff(
  data: Buffer,
  format: FontFormat,
): StructuralValidationResult {
  const WOFF_HEADER_SIZE = 44;
  const WOFF_TABLE_RECORD_SIZE = 20;

  if (data.length < WOFF_HEADER_SIZE) {
    return { ok: false, reason: "WOFF header is truncated." };
  }

  const declaredLength = data.readUInt32BE(8);
  if (declaredLength !== data.length) {
    return {
      ok: false,
      reason: `WOFF length field declares ${declaredLength} bytes but file is ${data.length} bytes.`,
    };
  }

  const numTables = data.readUInt16BE(12);
  if (numTables === 0) {
    return { ok: false, reason: "WOFF font contains no tables." };
  }
  if (numTables > MAX_SFNT_TABLES) {
    return {
      ok: false,
      reason: `WOFF font declares ${numTables} tables; maximum allowed is ${MAX_SFNT_TABLES}.`,
    };
  }

  const directorySize = WOFF_HEADER_SIZE + numTables * WOFF_TABLE_RECORD_SIZE;
  if (data.length < directorySize) {
    return {
      ok: false,
      reason: "WOFF table directory is truncated (file shorter than declared).",
    };
  }

  for (let i = 0; i < numTables; i++) {
    const recordOffset = WOFF_HEADER_SIZE + i * WOFF_TABLE_RECORD_SIZE;
    const tag = data
      .slice(recordOffset, recordOffset + 4)
      .toString("ascii")
      .replace(/\0/g, "");
    const tableOffset = data.readUInt32BE(recordOffset + 4);
    const compLength = data.readUInt32BE(recordOffset + 8);

    if (tableOffset > data.length || compLength > data.length - tableOffset) {
      return {
        ok: false,
        reason: `WOFF table "${tag}" declares offset ${tableOffset} and compressed length ${compLength}, which exceeds the file size of ${data.length} bytes.`,
      };
    }
  }

  return { ok: true, format };
}

// ---------------------------------------------------------------------------
// WOFF2 validation
// ---------------------------------------------------------------------------

/**
 * Parse and validate the WOFF2 header.
 *
 * WOFF2 header layout (bytes 0–47, same field order as WOFF):
 *   signature      uint32   (already verified)
 *   flavor         uint32
 *   length         uint32
 *   numTables      uint16
 *   reserved       uint16
 *   totalSfntSize  uint32   ← declared decompressed size; cap at 32 MiB
 *   totalCompressedSize uint32
 *   majorVersion   uint16
 *   minorVersion   uint16
 *   metaOffset     uint32
 *   metaLength     uint32
 *   metaOrigLength uint32
 *   privOffset     uint32
 *   privLength     uint32
 *
 * WOFF2 table directory entries are variable-length (packed format); we do not
 * parse them here because doing so would require significant complexity and would
 * duplicate fontkit's work. We only check the header fields.
 *
 * We intentionally do NOT decompress the Brotli stream. That is left to fontkit
 * in the extraction worker.
 */
function validateWoff2(
  data: Buffer,
  format: FontFormat,
): StructuralValidationResult {
  const WOFF2_HEADER_SIZE = 48;

  if (data.length < WOFF2_HEADER_SIZE) {
    return { ok: false, reason: "WOFF2 header is truncated." };
  }

  const declaredLength = data.readUInt32BE(8);
  if (declaredLength !== data.length) {
    return {
      ok: false,
      reason: `WOFF2 length field declares ${declaredLength} bytes but file is ${data.length} bytes.`,
    };
  }

  const numTables = data.readUInt16BE(12);
  if (numTables === 0) {
    return { ok: false, reason: "WOFF2 font contains no tables." };
  }
  if (numTables > MAX_SFNT_TABLES) {
    return {
      ok: false,
      reason: `WOFF2 font declares ${numTables} tables; maximum allowed is ${MAX_SFNT_TABLES}.`,
    };
  }

  const totalSfntSize = data.readUInt32BE(16);
  if (totalSfntSize > MAX_WOFF2_DECOMPRESSED_BYTES) {
    return {
      ok: false,
      reason: `WOFF2 declared decompressed size (${totalSfntSize} bytes) exceeds the maximum of ${MAX_WOFF2_DECOMPRESSED_BYTES} bytes.`,
    };
  }

  return { ok: true, format };
}
