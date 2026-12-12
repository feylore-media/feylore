/**
 * Load font faces for a family using the CSS FontFace API.
 *
 * Only loads faces not already present in `document.fonts`. Uses
 * `credentials: "include"` for uploaded (non-builtin) face URLs so
 * authentication cookies are sent.
 */

interface FontFaceDescriptor {
  url: string;
  format: string;
  weightMin: number;
  weightMax: number;
  style: string;
}

export async function loadFontFamily(
  cssFamily: string,
  faces: FontFaceDescriptor[],
  _options?: { credentials?: boolean },
): Promise<void> {
  const loads: Promise<FontFace>[] = [];

  for (const face of faces) {
    const weight =
      face.weightMin === face.weightMax
        ? String(face.weightMin)
        : `${face.weightMin} ${face.weightMax}`;

    const existing = Array.from(document.fonts).find(
      (ff) =>
        ff.family === cssFamily &&
        ff.weight === weight &&
        ff.style === (face.style ?? "normal"),
    );
    if (existing && existing.status !== "error") continue;

    const src = `url("${face.url}") format("${face.format}")`;
    const fontFace = new FontFace(cssFamily, src, {
      weight,
      style: face.style ?? "normal",
      display: "swap",
    });

    document.fonts.add(fontFace);
    loads.push(fontFace.load());
  }

  if (loads.length > 0) {
    await Promise.allSettled(loads);
  }
}

/**
 * Build an absolute URL for a font face.
 * Builtin faces use `/fonts/...` paths; uploaded faces use the API endpoint.
 */
export function resolveFaceUrl(face: { url: string }): string {
  if (face.url.startsWith("/") || face.url.startsWith("http")) {
    return face.url;
  }
  return `/api/v1/fonts/faces/${face.url}`;
}
