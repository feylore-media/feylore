export const GRID_SCALE_MIN = 1;
export const GRID_SCALE_MAX = 5;
export const GRID_SCALE_DEFAULT = 3;

const SCALE_WIDTH_REM: Record<number, string> = {
  1: "7.25rem",
  2: "8.5rem",
  3: "10rem",
  4: "11.5rem",
  5: "13.25rem",
};

export const GRID_SCALE_LABELS: Record<number, string> = {
  1: "Compact",
  2: "Small",
  3: "Medium",
  4: "Large",
  5: "Showcase",
};

/** Maps a persisted Grid Scale step (1-5) to a responsive CSS minimum card width. */
export function gridScaleToMinWidth(scale: number): string {
  const clamped = Math.min(
    GRID_SCALE_MAX,
    Math.max(GRID_SCALE_MIN, Math.round(scale)),
  );
  return SCALE_WIDTH_REM[clamped] ?? SCALE_WIDTH_REM[GRID_SCALE_DEFAULT];
}
