import { z } from "zod";

export const mediaConvertRequestSchema = z.object({
  representationId: z.string().uuid(),
  targetFormat: z.enum(["epub", "m4b"]).default("epub"),
  validateOutput: z.boolean().default(false),
});
export type MediaConvertRequest = z.infer<typeof mediaConvertRequestSchema>;

export const mediaAlignRequestSchema = z.object({
  bookId: z.string().min(1).max(32),
  audiobookId: z.string().min(1).max(32),
  bookRepresentationId: z.string().uuid().optional(),
  audiobookRepresentationId: z.string().uuid().optional(),
});
export type MediaAlignRequest = z.infer<typeof mediaAlignRequestSchema>;

export const mediaOrganizeRequestSchema = z.object({
  representationId: z.string().uuid(),
  destinationStorageId: z.string().uuid().optional(),
  template: z.string().min(1).max(256).optional(),
  dryRun: z.boolean().default(false),
});
export type MediaOrganizeRequest = z.infer<typeof mediaOrganizeRequestSchema>;

export const mediaEnrichRequestSchema = z.object({
  subjectType: z.enum([
    "book",
    "audiobook",
    "album",
    "movie",
    "tv_show",
    "tv_episode",
  ]),
  subjectId: z.string().min(1).max(64),
  mode: z
    .enum([
      "local-enrichment",
      "missing-only",
      "provider-priority",
      "provider-consensus",
    ])
    .default("missing-only"),
  allowOverwrite: z.boolean().default(false),
});
export type MediaEnrichRequest = z.infer<typeof mediaEnrichRequestSchema>;

export const conversionSettingsSchema = z.object({
  calibrePath: z.string().max(512).optional(),
  ffmpegPath: z.string().max(512).optional(),
  epubcheckEnabled: z.boolean().default(false),
  defaultDestinationTemplates: z
    .object({
      books: z.string().max(256).default("{author}/{title}/{title}.{ext}"),
      audiobooks: z.string().max(256).default("{author}/{title}/{filename}"),
      music: z.string().max(256).default("{artist}/{album}/{filename}"),
      movies: z.string().max(256).default("{title} ({year})/{filename}"),
      tv: z.string().max(256).default("{show}/Season {season}/{filename}"),
    })
    .default({
      books: "{author}/{title}/{title}.{ext}",
      audiobooks: "{author}/{title}/{filename}",
      music: "{artist}/{album}/{filename}",
      movies: "{title} ({year})/{filename}",
      tv: "{show}/Season {season}/{filename}",
    }),
});
export type ConversionSettings = z.infer<typeof conversionSettingsSchema>;

const UNSAFE_SEGMENT_CHARS = /[<>:"/\\|?*]/g;
const WINDOWS_RESERVED = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i;

function stripControlChars(value: string): string {
  let out = "";
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i);
    if (code >= 0x20) out += value[i];
  }
  return out;
}

export function sanitizePathSegment(
  value: string,
  fallback = "Unknown",
): string {
  const cleaned = stripControlChars(value.normalize("NFKC"))
    .replace(UNSAFE_SEGMENT_CHARS, "")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/[. ]+$/g, "");
  if (
    !cleaned ||
    cleaned === "." ||
    cleaned === ".." ||
    WINDOWS_RESERVED.test(cleaned)
  ) {
    return fallback;
  }
  return cleaned.slice(0, 120);
}

const ALLOWED_TOKENS = new Set([
  "author",
  "artist",
  "album",
  "title",
  "series",
  "seriesNumber",
  "year",
  "show",
  "season",
  "episode",
  "filename",
  "ext",
]);

export function validateDestinationTemplate(template: string): {
  valid: boolean;
  error?: string;
} {
  if (!template.trim() || template.length > 256) {
    return { valid: false, error: "Template must be 1-256 characters" };
  }
  if (
    template.startsWith("/") ||
    template.includes("\\") ||
    template.includes("..")
  ) {
    return {
      valid: false,
      error: "Template must be a safe relative POSIX path",
    };
  }
  const tokens = [...template.matchAll(/\{([^}]+)\}/g)].map((m) => m[1]!);
  for (const token of tokens) {
    if (!ALLOWED_TOKENS.has(token)) {
      return { valid: false, error: `Unsupported template token: {${token}}` };
    }
  }
  return { valid: true };
}

export function renderDestinationTemplate(
  template: string,
  values: Partial<Record<string, string | number | undefined>>,
): string {
  const check = validateDestinationTemplate(template);
  if (!check.valid) throw new Error(check.error);

  const rendered = template.replace(/\{([^}]+)\}/g, (_, token: string) => {
    const raw = values[token];
    if (raw === undefined || raw === null || String(raw).trim() === "") {
      if (token === "year" || token === "series" || token === "seriesNumber") {
        return "";
      }
      return "Unknown";
    }
    if (token === "ext") {
      return (
        String(raw)
          .replace(/^\./, "")
          .toLowerCase()
          .replace(/[^a-z0-9]/g, "") || "bin"
      );
    }
    return sanitizePathSegment(String(raw));
  });

  // Clean up empty parentheses (e.g. "Title ()") and repeated slashes
  const segments = rendered
    .replace(/\(\s*\)/g, "")
    .split("/")
    .map((s) => s.trim().replace(/[. ]+$/g, ""))
    .filter((s) => s.length > 0 && s !== "." && s !== "..");

  if (!segments.length) {
    throw new Error("Rendered destination path is empty");
  }
  return segments.join("/");
}
