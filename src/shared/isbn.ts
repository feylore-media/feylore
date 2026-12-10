/** ISBN interpretation belongs to the consumer, never the generic scanner. */
export function normalizeBookIsbn(raw: string): string | null {
  const value = raw
    .trim()
    .replace(/^(?:urn:isbn:|ISBN(?:-1[03])?:?\s*)/i, "")
    .replace(/[\s-]/g, "")
    .toUpperCase();
  if (/^\d{9}[\dX]$/.test(value)) {
    const sum = [...value].reduce(
      (n, c, i) => n + (c === "X" ? 10 : Number(c)) * (10 - i),
      0,
    );
    return sum % 11 === 0 ? value : null;
  }
  if (/^97[89]\d{10}$/.test(value)) {
    const sum = [...value].reduce(
      (n, c, i) => n + Number(c) * (i % 2 ? 3 : 1),
      0,
    );
    return sum % 10 === 0 ? value : null;
  }
  return null;
}

export function isbn13(value: string): string {
  if (value.length === 13) return value;
  const base = "978" + value.slice(0, 9);
  const sum = [...base].reduce((n, c, i) => n + Number(c) * (i % 2 ? 3 : 1), 0);
  return base + ((10 - (sum % 10)) % 10);
}

export function equivalentIsbns(value: string): string[] {
  const full = isbn13(value);
  if (!full.startsWith("978")) return [full];
  const base = full.slice(3, 12);
  const check =
    (11 - ([...base].reduce((n, c, i) => n + Number(c) * (10 - i), 0) % 11)) %
    11;
  return [full, base + (check === 10 ? "X" : check)];
}
