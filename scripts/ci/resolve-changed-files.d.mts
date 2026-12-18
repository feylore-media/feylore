export type DiffRange =
  { full: true; reason: string } | { full: false; range: string };

export type ChangedFileResolution =
  | { full: true; reason: string; files: string[] }
  | { full: false; range: string; files: string[] };

export function resolveDiffRange(input: {
  eventName: string;
  event: unknown;
  forceFull?: boolean;
}): DiffRange;

export function resolveChangedFiles(
  input: { eventName: string; event: unknown; forceFull?: boolean },
  runDiff: (range: string) => string[],
): ChangedFileResolution;
