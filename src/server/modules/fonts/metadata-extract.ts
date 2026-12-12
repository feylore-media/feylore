/**
 * Font metadata extraction — shared extract + worker entry point.
 *
 * When loaded as a worker_thread, receives a font file buffer via workerData
 * and posts back extracted metadata or an error. The extract function is also
 * exported so the coordinator can fall back in-process when the compiled
 * worker script is unavailable (vitest / tsx source runs).
 *
 * Uses fontkit/core with only TTFFont, WOFFFont, WOFF2Font registered
 * (no collection/DFONT support).
 */

import { parentPort, workerData } from "node:worker_threads";
import type { FontMetadataResult } from "./metadata-types.js";

export type { FontMetadataResult } from "./metadata-types.js";

/* eslint-disable @typescript-eslint/no-explicit-any */
export async function extractFontMetadataFromBuffer(
  data: Buffer,
): Promise<FontMetadataResult> {
  // Dynamic import so the worker crash on OOM stays inside the thread.
  const fontkitCore = await import("fontkit");
  const fontkit: any = fontkitCore.default ?? fontkitCore;
  const font: any = fontkit.create(data);

  // Prefer typographic (OS/2) family name, fall back to name table family.
  const familyName: string =
    font.preferredFamily ??
    font["OS/2"]?.typoFamily ??
    font.familyName ??
    "Unknown";

  const fullName: string = font.fullName ?? familyName;
  const postscriptName: string | null = font.postscriptName ?? null;

  // Weight from OS/2 table or fvar axes.
  let weightMin = 400;
  let weightMax = 400;
  const os2 = font["OS/2"];
  if (os2?.usWeightClass) {
    weightMin = os2.usWeightClass;
    weightMax = os2.usWeightClass;
  }

  // Style detection from OS/2 or head flags.
  let style: "normal" | "italic" | "oblique" = "normal";
  if (os2?.fsSelection !== undefined) {
    if (os2.fsSelection & 1) style = "italic";
    else if (os2.fsSelection & 512) style = "oblique";
  } else {
    const head = font.head;
    if (head?.macStyle & 2) style = "italic";
  }

  // Stretch from OS/2.
  const stretchMap: Record<number, number> = {
    1: 50,
    2: 62,
    3: 75,
    4: 87,
    5: 100,
    6: 112,
    7: 125,
    8: 150,
    9: 200,
  };
  let stretch = 100;
  if (os2?.usWidthClass) {
    stretch = stretchMap[os2.usWidthClass] ?? 100;
  }

  // Variable font detection.
  const isVariable =
    !!font.variationAxes && Object.keys(font.variationAxes).length > 0;
  let axes: Record<string, unknown> | null = null;

  if (isVariable && font.variationAxes) {
    axes = {};
    for (const [tag, axis] of Object.entries(font.variationAxes) as [
      string,
      any,
    ][]) {
      axes[tag] = {
        min: axis.min,
        default: axis.default,
        max: axis.max,
        name: axis.name ?? tag,
      };
    }
    // Update weight range from wght axis if present.
    const wghtAxis = axes.wght as { min: number; max: number } | undefined;
    if (wghtAxis) {
      weightMin = wghtAxis.min;
      weightMax = wghtAxis.max;
    }
  }

  return {
    familyName,
    fullName,
    postscriptName,
    weightMin,
    weightMax,
    style,
    stretch,
    isVariable,
    axes,
  };
}
/* eslint-enable @typescript-eslint/no-explicit-any */

const port = parentPort;
if (port) {
  const buffer = workerData?.buffer;
  if (!Buffer.isBuffer(buffer)) {
    port.postMessage({ error: "No buffer provided" });
  } else {
    extractFontMetadataFromBuffer(buffer)
      .then((result) => port.postMessage({ result }))
      .catch((err) =>
        port.postMessage({
          error: err instanceof Error ? err.message : String(err),
        }),
      );
  }
}
