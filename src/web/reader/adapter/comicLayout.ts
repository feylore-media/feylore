/** Cover-aware spreads keep the first canonical page alone, then pair pages. */
export function comicSpread(allPageIndices: number[], currentPageIndex: number): number[] {
  const current = Math.max(0, allPageIndices.indexOf(currentPageIndex));
  if (current <= 0) return allPageIndices.slice(0, 1);
  const start = 1 + Math.floor((current - 1) / 2) * 2;
  return allPageIndices.slice(start, start + 2);
}

export function nextComicSpreadPage(allPageIndices: number[], currentPageIndex: number, direction: -1 | 1) {
  const spread = comicSpread(allPageIndices, currentPageIndex);
  const target = allPageIndices.indexOf(direction > 0 ? spread.at(-1)! : spread[0]!);
  return allPageIndices[target + direction];
}
