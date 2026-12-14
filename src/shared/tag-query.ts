export const tagPrefix = /^(#|tag:)/i;

// Only one prefix per label is syntax. "##" selects the literal tag "#".
export function tagLabels(query: string) {
  if (!tagPrefix.test(query.trim())) return [];
  return query
    .trim()
    .split(",")
    .map((label, index) =>
      label
        .trim()
        .replace(index === 0 ? tagPrefix : /^#/, "")
        .trim(),
    )
    .filter(Boolean);
}
export function tagQuery(labels: string[]) {
  return labels.map((label) => "#" + label).join(", ");
}
