const NUMBERED_COMIC_RE =
  /^(?:(annual|special)\s*)?#?\s*(\d+)(?:\.(\d+))?\s*([a-z]+)?$/i;

export interface ComicNumber {
  display: string;
  sortKey: string;
  kind: "number" | "annual" | "special" | "named";
  whole?: number;
  fraction?: number;
  suffix?: string;
}

function pad(value: string, width: number): string {
  return value.padStart(width, "0");
}

/** Parse common comic issue and chapter labels without losing their display form. */
export function parseComicNumber(input: string): ComicNumber {
  const display = input.trim().replace(/\s+/g, " ");
  if (!display) throw new Error("Comic number cannot be empty");

  const match = NUMBERED_COMIC_RE.exec(display);
  if (!match) {
    return {
      display,
      kind: "named",
      sortKey: `3|${display
        .normalize("NFKC")
        .toLocaleLowerCase("en")
        .replace(/[^a-z0-9]+/g, " ")
        .trim()}`,
    };
  }

  const [, qualifier, wholeText, fractionText, suffixText] = match;
  const whole = Number(wholeText);
  const fraction =
    fractionText === undefined ? undefined : Number(fractionText);
  const suffix = suffixText?.toLocaleLowerCase("en");
  const kind = qualifier?.toLocaleLowerCase("en") as
    "annual" | "special" | undefined;
  const variantRank = fractionText !== undefined ? 1 : suffix ? 2 : 0;
  const fractionKey =
    fractionText === undefined
      ? ""
      : pad(fractionText.replace(/0+$/, "") || "0", 12);

  return {
    display,
    kind: kind ?? "number",
    whole,
    ...(fraction === undefined ? {} : { fraction }),
    ...(suffix ? { suffix } : {}),
    sortKey: `${kind === "annual" ? 1 : kind === "special" ? 2 : 0}|${pad(String(whole), 10)}|${variantRank}|${fractionKey}|${suffix ?? ""}`,
  };
}

export function compareComicNumbers(left: string, right: string): number {
  const a = parseComicNumber(left).sortKey;
  const b = parseComicNumber(right).sortKey;
  return a < b ? -1 : a > b ? 1 : 0;
}
