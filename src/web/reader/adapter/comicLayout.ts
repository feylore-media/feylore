export interface ComicSpreadOptions {
  solo?: (pageIndex: number) => boolean;
  wide?: (pageIndex: number) => boolean;
}

/** Cover-aware spreads pair only ordinary pages. Corrections and known-wide pages
 * remain alone; unknown dimensions are paired until the visible pages are measured. */
export function comicSpread(
  allPageIndices: number[],
  currentPageIndex: number,
  options: ComicSpreadOptions = {},
): number[] {
  if (!allPageIndices.length) return [];
  const groups: number[][] = [];
  for (let index = 0; index < allPageIndices.length;) {
    const page = allPageIndices[index]!;
    const isSolo = index === 0 || options.solo?.(page) || options.wide?.(page);
    if (isSolo) {
      groups.push([page]);
      index += 1;
      continue;
    }
    const next = allPageIndices[index + 1];
    if (next !== undefined && !options.solo?.(next) && !options.wide?.(next)) {
      groups.push([page, next]);
      index += 2;
    } else {
      groups.push([page]);
      index += 1;
    }
  }
  return (
    groups.find((group) => group.includes(currentPageIndex)) ?? [
      currentPageIndex,
    ]
  );
}

export function nextComicSpreadPage(
  allPageIndices: number[],
  currentPageIndex: number,
  direction: -1 | 1,
  options: ComicSpreadOptions = {},
) {
  const groups: number[][] = [];
  for (const pageIndex of allPageIndices) {
    const current = groups.at(-1);
    const canPair =
      groups.length > 0 &&
      current?.length === 1 &&
      current[0] !== allPageIndices[0] &&
      !options.solo?.(current[0]!) &&
      !options.wide?.(current[0]!) &&
      !options.solo?.(pageIndex) &&
      !options.wide?.(pageIndex);
    if (canPair) current!.push(pageIndex);
    else groups.push([pageIndex]);
  }
  const groupIndex = groups.findIndex((group) =>
    group.includes(currentPageIndex),
  );
  return groups[groupIndex + direction]?.[
    direction > 0 ? 0 : groups[groupIndex + direction]!.length - 1
  ];
}
