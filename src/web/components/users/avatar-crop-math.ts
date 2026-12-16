export interface ImageDimensions {
  width: number;
  height: number;
}

export interface CropState {
  /** Zoom multiplier >= 1 (1 = fit shortest edge to viewport). */
  zoom: number;
  /** Pan offset in viewport pixels relative to center. */
  offsetX: number;
  offsetY: number;
}

export interface CropRect {
  sx: number;
  sy: number;
  sWidth: number;
  sHeight: number;
}

export const AVATAR_MIN_ZOOM = 1;
export const AVATAR_MAX_ZOOM = 3;
export const AVATAR_OUTPUT_SIZE = 512;

export function baseScaleForViewport(
  natural: ImageDimensions,
  viewportSize: number,
): number {
  const shortest = Math.min(natural.width, natural.height);
  if (shortest <= 0 || viewportSize <= 0) return 1;
  return viewportSize / shortest;
}

export function clampCropState(
  natural: ImageDimensions,
  viewportSize: number,
  state: CropState,
): CropState {
  const zoom = Math.min(AVATAR_MAX_ZOOM, Math.max(AVATAR_MIN_ZOOM, state.zoom));
  const scale = baseScaleForViewport(natural, viewportSize) * zoom;
  const renderedWidth = natural.width * scale;
  const renderedHeight = natural.height * scale;
  const maxOffsetX = Math.max(0, (renderedWidth - viewportSize) / 2);
  const maxOffsetY = Math.max(0, (renderedHeight - viewportSize) / 2);
  return {
    zoom,
    offsetX: Math.min(maxOffsetX, Math.max(-maxOffsetX, state.offsetX)),
    offsetY: Math.min(maxOffsetY, Math.max(-maxOffsetY, state.offsetY)),
  };
}

/**
 * Computes the source rectangle in natural image pixels that fills the square
 * crop viewport for a given zoom and pan offset.
 */
export function computeSourceCropRect(
  natural: ImageDimensions,
  viewportSize: number,
  state: CropState,
): CropRect {
  const clamped = clampCropState(natural, viewportSize, state);
  const scale = baseScaleForViewport(natural, viewportSize) * clamped.zoom;
  const cropNaturalSize = Math.min(
    natural.width,
    natural.height,
    viewportSize / scale,
  );
  const centerX = natural.width / 2 - clamped.offsetX / scale;
  const centerY = natural.height / 2 - clamped.offsetY / scale;
  const sx = Math.min(
    Math.max(0, centerX - cropNaturalSize / 2),
    Math.max(0, natural.width - cropNaturalSize),
  );
  const sy = Math.min(
    Math.max(0, centerY - cropNaturalSize / 2),
    Math.max(0, natural.height - cropNaturalSize),
  );
  return {
    sx,
    sy,
    sWidth: cropNaturalSize,
    sHeight: cropNaturalSize,
  };
}
