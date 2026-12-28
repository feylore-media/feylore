import { createHash } from "node:crypto";
import type { ComicPageEdit, ComicLayout } from "../../../shared/comics.js";
import { ValidationError } from "../../../shared/errors.js";
import type { ArchiveEntry } from "../media-extraction/archive.js";

// Source indices stay stable across reorder and exclusion. Reserve a disjoint
// range for the trailing half of a split page, above the archive entry limit.
export const trailingHalf = 100000;
const natural = new Intl.Collator("en", { numeric: true, sensitivity: "base" });
export function pageIndexFor(entries: ArchiveEntry[]) {
  const images = entries
    .filter((e) => /\.(?:avif|gif|jpe?g|png|webp)$/i.test(e.name))
    .sort((a, b) =>
      natural.compare(
        a.name.replaceAll("\\", "/"),
        b.name.replaceAll("\\", "/"),
      ),
    );
  const revision = createHash("sha256")
    .update(JSON.stringify(images.map((e) => [e.name, e.size, e.crc])))
    .digest("hex");
  return { images, revision };
}
export function validateLayout(layout: ComicLayout, count: number) {
  const ids = layout.edits?.map((e) => e.index) ?? [];
  for (const indices of [ids, layout.order ?? []]) {
    if (
      new Set(indices).size !== indices.length ||
      indices.some((i) => i < 0 || i >= count)
    )
      throw new ValidationError("Invalid or duplicate page reference");
  }
  if (layout.order && layout.order.length !== count)
    throw new ValidationError("Page order must include each source page");
}
export function transforms(edit?: ComicPageEdit) {
  return !!(edit?.split || edit?.rotation || edit?.crop);
}
let active = 0;
export async function transformPage(
  input: Buffer,
  edit: ComicPageEdit,
  second: boolean,
) {
  if (active >= 3)
    throw new ValidationError("Image processing is busy. Retry shortly.");
  active++;
  try {
    const { default: sharp } = await import("sharp");
    const image = sharp(input, {
      limitInputPixels: 24000000,
      failOn: "error",
      pages: 1,
    });
    const { width, height, format } = await image.metadata();
    if (
      !["jpeg", "png", "gif", "webp", "heif"].includes(format) ||
      !width ||
      !height
    )
      throw new ValidationError("Unsupported page image");
    const swap = edit.rotation === 90 || edit.rotation === 270;
    const w = swap ? height : width,
      h = swap ? width : height;
    const c = edit.crop;
    let left = Math.floor((w * (c?.left ?? 0)) / 100),
      right = w - Math.floor((w * (c?.right ?? 0)) / 100);
    const top = Math.floor((h * (c?.top ?? 0)) / 100),
      bottom = h - Math.floor((h * (c?.bottom ?? 0)) / 100);
    if (edit.split) {
      if (right - left < 2)
        throw new ValidationError("Page too narrow to split");
      const middle = Math.floor((left + right) / 2);
      if (second === (edit.split === "ltr")) left = middle;
      else right = middle;
    }
    return await image
      .rotate(edit.rotation ?? 0)
      .extract({ left, top, width: right - left, height: bottom - top })
      .png()
      .timeout({ seconds: 12 })
      .toBuffer();
  } finally {
    active--;
  }
}
