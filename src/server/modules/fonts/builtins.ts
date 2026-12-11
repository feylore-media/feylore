/**
 * Built-in font manifest reader.
 *
 * Built-in fonts ship with the application binary and are declared in
 * `assets/fonts/manifest.json`. Each entry uses `builtinAssetKey` (a path
 * relative to the assets/fonts/ directory) rather than a file storage record.
 *
 * The manifest is populated as part of Themes 1.0 work. This stub reads and
 * validates the manifest shape but does not perform any database operations.
 *
 * See docs/FONTS.md §4 for the built-in font architecture.
 */

import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { z } from "zod";

const builtinFontFaceManifestEntrySchema = z.object({
  /** Relative path under assets/fonts/. Used as builtinAssetKey. */
  assetKey: z.string(),
  /** Font format detected from the file. */
  format: z.enum(["woff2", "woff", "ttf", "otf"]),
  weightMin: z.number().int().min(1).max(1000),
  weightMax: z.number().int().min(1).max(1000),
  style: z.enum(["normal", "italic", "oblique"]).default("normal"),
  stretch: z.number().int().default(100),
  isVariable: z.boolean().default(false),
});
export type BuiltinFontFaceManifestEntry = z.infer<
  typeof builtinFontFaceManifestEntrySchema
>;

const builtinFontFamilyManifestEntrySchema = z.object({
  /** Matches font_families.slug. */
  slug: z.string(),
  internalName: z.string(),
  displayLabel: z.string(),
  category: z.enum([
    "serif",
    "sans-serif",
    "monospace",
    "display",
    "handwriting",
    "other",
  ]),
  cssFamily: z.string(),
  faces: z.array(builtinFontFaceManifestEntrySchema),
});
export type BuiltinFontFamilyManifestEntry = z.infer<
  typeof builtinFontFamilyManifestEntrySchema
>;

const builtinFontManifestSchema = z.object({
  /** Schema version. */
  v: z.literal(1),
  families: z.array(builtinFontFamilyManifestEntrySchema),
});
export type BuiltinFontManifest = z.infer<typeof builtinFontManifestSchema>;

/**
 * Read the built-in font manifest from assets/fonts/manifest.json.
 *
 * Returns an empty manifest if the file does not exist (expected during early
 * development before built-in fonts are added).
 *
 * @param assetsRoot - Absolute path to the application's assets directory.
 */
export async function readBuiltinManifest(
  assetsRoot: string,
): Promise<BuiltinFontManifest> {
  const manifestPath = resolve(assetsRoot, "fonts", "manifest.json");
  let raw: string;
  try {
    raw = await readFile(manifestPath, "utf-8");
  } catch (err: unknown) {
    if (
      typeof err === "object" &&
      err !== null &&
      "code" in err &&
      (err as NodeJS.ErrnoException).code === "ENOENT"
    ) {
      // Manifest not yet present — return empty manifest
      return { v: 1, families: [] };
    }
    throw err;
  }

  const parsed = builtinFontManifestSchema.safeParse(JSON.parse(raw));
  if (!parsed.success) {
    throw new Error(
      `Built-in font manifest at ${manifestPath} is invalid: ${parsed.error.message}`,
    );
  }
  return parsed.data;
}
