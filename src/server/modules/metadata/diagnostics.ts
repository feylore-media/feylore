/** Diagnostics may contain untrusted provider payloads; never echo credentials or URL queries. */
export function redactMetadataDiagnostic(
  value: unknown,
  secrets: string[] = [],
): unknown {
  if (typeof value === "string") {
    let safe = value;
    for (const secret of secrets)
      if (secret) safe = safe.replaceAll(secret, "[redacted]");
    return safe.replace(/https?:\/\/[^\s"<>]+/gi, (url) => {
      try {
        const parsed = new URL(url);
        parsed.username = "";
        parsed.password = "";
        parsed.search = "";
        parsed.hash = "";
        return parsed.toString();
      } catch {
        return "[redacted URL]";
      }
    });
  }
  if (Array.isArray(value))
    return value.map((entry) => redactMetadataDiagnostic(entry, secrets));
  if (value && typeof value === "object")
    return Object.fromEntries(
      Object.entries(value).map(([key, entry]) => [
        key,
        /secret|password|token|credential|cookie|authorization|api.?key|root.?path|relative.?path/i.test(
          key,
        )
          ? "[redacted]"
          : redactMetadataDiagnostic(entry, secrets),
      ]),
    );
  return value;
}
