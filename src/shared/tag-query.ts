export const tagPrefix = /^(#|tag:)/i;

// Only one prefix per label is syntax. "##" selects the literal tag "#".
export function tagLabels(query: string) {
  if (!tagPrefix.test(query.trim())) return [];
  // Only escape commas and backslashes. Keep historical unescaped queries.
  const parts = [""];
  const value = query.trim();
  for (let i = 0; i < value.length; i++) {
    const char = value[i];
    if (char === "\\" && (value[i + 1] === "\\" || value[i + 1] === ",")) {
      parts[parts.length - 1] += value[++i];
    } else if (char === ",") parts.push("");
    else parts[parts.length - 1] += char;
  }
  return parts
    .map((label, index) =>
      label
        .trim()
        .replace(index === 0 ? tagPrefix : /^#/, "")
        .trim(),
    )
    .filter(Boolean);
}
export function tagQuery(labels: string[]) {
  return labels
    .map((label) => "#" + label.replace(/[\\,]/g, "\\$&"))
    .join(", ");
}
