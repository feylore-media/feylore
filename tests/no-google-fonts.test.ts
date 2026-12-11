/**
 * Verifies that no Google Fonts external references remain in the application.
 *
 * Google Fonts were removed in Fonts 1.0 (see docs/FONTS.md). Feylore serves
 * fonts from its own bundle and does not rely on external CDNs for typography.
 *
 * This test fails if `fonts.googleapis.com` or `fonts.gstatic.com` appear in
 * any source file under src/web or in theme-init.js, ensuring regressions are
 * caught at CI time.
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { globSync } from "glob";

const ROOT = resolve(import.meta.dirname, "..");

const GOOGLE_FONTS_PATTERNS = [
  "fonts.googleapis.com",
  "fonts.gstatic.com",
];

/** Files and directories to scan. */
const SCAN_GLOBS = [
  "src/web/**/*.{ts,tsx,js,css,html}",
  "src/web/public/theme-init.js",
];

/** Paths explicitly excluded from the scan (e.g. this test file itself). */
const EXCLUDED_PATHS = new Set([
  resolve(ROOT, "tests/no-google-fonts.test.ts"),
]);

function scanForGoogleFonts(): { file: string; line: number; text: string }[] {
  const findings: { file: string; line: number; text: string }[] = [];

  const files = SCAN_GLOBS.flatMap((pattern) =>
    globSync(pattern, { cwd: ROOT, absolute: true }),
  );

  for (const file of files) {
    if (EXCLUDED_PATHS.has(file)) continue;

    let content: string;
    try {
      content = readFileSync(file, "utf-8");
    } catch {
      // Skip files that can't be read (shouldn't happen in CI)
      continue;
    }

    const lines = content.split("\n");
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i] ?? "";
      for (const pattern of GOOGLE_FONTS_PATTERNS) {
        if (line.includes(pattern)) {
          findings.push({ file, line: i + 1, text: line.trim() });
        }
      }
    }
  }

  return findings;
}

describe("Google Fonts removal", () => {
  it("theme-init.js does not reference Google Fonts", () => {
    const themeInit = readFileSync(
      resolve(ROOT, "src/web/public/theme-init.js"),
      "utf-8",
    );
    for (const pattern of GOOGLE_FONTS_PATTERNS) {
      expect(themeInit).not.toContain(pattern);
    }
  });

  it("no source file under src/web references fonts.googleapis.com or fonts.gstatic.com", () => {
    const findings = scanForGoogleFonts();
    if (findings.length > 0) {
      const message = findings
        .map((f) => `  ${f.file}:${f.line}  ${f.text}`)
        .join("\n");
      throw new Error(
        `Google Fonts references found (see docs/FONTS.md for context):\n${message}`,
      );
    }
    expect(findings).toHaveLength(0);
  });
});
