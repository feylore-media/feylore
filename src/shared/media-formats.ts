/** Approved inventory. Eligibility requires explicit module context, never an extension alone. */
export type FormatModule =
  | "books"
  | "comics"
  | "audiobooks"
  | "music"
  | "movies"
  | "tv"
  | "podcasts"
  | "ttrpg";
export type FormatRole =
  | "media"
  | "artwork"
  | "subtitle"
  | "metadata"
  | "grouping"
  | "playlist"
  | "transport";
export const MEDIA_FORMAT_POLICY_VERSION = 1;
const audio = [
  { id: "mp3", modules: ["audiobooks", "music", "podcasts"] },
  { id: "m4b", modules: ["audiobooks"] },
  { id: "m4a", modules: ["audiobooks", "music", "podcasts"] },
  { id: "opus", modules: ["audiobooks", "music", "podcasts"] },
  { id: "flac", modules: ["music"] },
  { id: "wav", modules: ["music"] },
  { id: "aac", modules: ["music", "podcasts"] },
  { id: "ogg", modules: ["music", "podcasts"] },
] as const;
export const MEDIA_FORMATS = [
  ...["epub", "pdf"].map((id) => ({
    id,
    modules: ["books", "ttrpg"] as readonly FormatModule[],
    role: "media" as const,
  })),
  ...["mobi", "azw", "azw3", "fb2"].map((id) => ({
    id,
    modules: ["books"] as readonly FormatModule[],
    role: "media" as const,
  })),
  ...["cbz", "cbr", "cb7"].map((id) => ({
    id,
    modules: ["books", "comics"] as readonly FormatModule[],
    role: "media" as const,
  })),
  ...audio.map((entry) => ({ ...entry, role: "media" as const })),
  ...["mkv", "mp4", "avi", "mov", "webm", "m4v"].map((id) => ({
    id,
    modules: ["movies", "tv"] as readonly FormatModule[],
    role: "media" as const,
  })),
  ...(
    [
      ["artwork", ["png", "webp", "jpg", "jpeg"]],
      ["subtitle", ["srt", "ass", "ssa", "vtt", "sub", "idx"]],
      ["metadata", ["opf", "nfo", "json", "comicinfo.xml"]],
      ["grouping", ["cue"]],
      ["playlist", ["m3u", "m3u8"]],
      ["transport", ["zip", "rar", "7z"]],
    ] as const
  ).flatMap(([role, ids]) =>
    ids.map((id) => ({ id, modules: [] as readonly FormatModule[], role })),
  ),
] as const;

export function formatCandidate(filename: string) {
  const name = filename.replaceAll("\\", "/").split("/").at(-1)!.toLowerCase();
  const extension = name.split(".").at(-1);
  return MEDIA_FORMATS.find(
    (entry) => entry.id === (name === "comicinfo.xml" ? name : extension),
  );
}
export function eligibleFormat(filename: string, module: FormatModule) {
  const candidate = formatCandidate(filename);
  return candidate?.role === "media" &&
    (candidate.modules as readonly FormatModule[]).includes(module)
    ? candidate
    : undefined;
}

/** A representation label cannot override the library's file eligibility. */
export function videoRepresentationFormat(
  filename: string,
  module: "movies" | "tv",
  requested = "video",
) {
  const candidate = eligibleFormat(filename, module);
  return candidate && (requested === "video" || requested === candidate.id)
    ? requested
    : undefined;
}

export function libraryFormatModule(library: {
  contentType: string | null;
  intendedDomain?: string | null;
}): FormatModule | undefined {
  if (library.contentType === "book")
    return library.intendedDomain === "ttrpg"
      ? "ttrpg"
      : library.intendedDomain === "comics"
        ? "comics"
        : "books";
  if (library.contentType === "audiobook")
    return library.intendedDomain === "podcasts" ? "podcasts" : "audiobooks";
  if (["music", "movies", "tv"].includes(library.contentType ?? ""))
    return library.contentType as FormatModule;
}

/** Separate operational claims; inventory membership alone certifies no operation. */
export function formatCapabilities(filename: string, module: FormatModule) {
  const entry = eligibleFormat(filename, module);
  const publication =
    entry &&
    ["books", "comics", "ttrpg"].includes(module) &&
    ["epub", "pdf", "cbz", "cbr", "cb7", "mobi", "azw", "azw3", "fb2"].includes(
      entry.id,
    );
  const audiobook =
    !!entry && ["audiobooks", "music", "podcasts"].includes(module);
  const video = !!entry && ["movies", "tv"].includes(module);
  return {
    eligible: !!entry,
    containerRecognition:
      publication || audiobook || video ? "implemented" : "unavailable",
    validation:
      publication || audiobook || video ? "bounded-inspection" : "unavailable",
    metadataExtraction:
      (entry && ["epub", "cbz", "cbr", "cb7", "fb2"].includes(entry.id)) ||
      audiobook ||
      video
        ? "embedded"
        : publication
          ? "filename-fallback"
          : "unavailable",
    managedIngestion:
      publication || audiobook || video ? "implemented" : "unavailable",
    playbackRendering: "separate-capability",
    conversion:
      entry?.id === "epub" && ["books", "ttrpg"].includes(module)
        ? "registered-capability"
        : "unavailable",
    enhancement: "unavailable",
  } as const;
}

/** Runtime capability families retain actual file-type routing in profiles. */
export function capabilityFormat(module: string, format: string) {
  const candidate = MEDIA_FORMATS.find((f) => f.id === format);
  if (
    candidate?.role &&
    candidate.role !== "media" &&
    candidate.role !== "transport"
  )
    return "companion";
  if (candidate?.role === "media") {
    if (["audiobooks", "music", "podcasts"].includes(module)) return "audio";
    if (["movies", "tv"].includes(module)) return "video";
  }
  return format;
}
