export function shouldVirtualizeCollection(
  itemCount: number,
  threshold = 100,
): boolean {
  return itemCount > threshold;
}
