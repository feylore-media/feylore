const ELEMENTS: Record<string, string> = {
  title: "Title",
  series: "Series",
  seriesNumber: "Number",
  volume: "Volume",
  count: "Count",
  alternateSeriesCount: "AlternateCount",
  alternateSeries: "AlternateSeries",
  alternateNumber: "AlternateNumber",
  seriesGroup: "SeriesGroup",
  year: "Year",
  month: "Month",
  day: "Day",
  publisher: "Publisher",
  imprint: "Imprint",
  description: "Summary",
  language: "LanguageISO",
  ageRating: "AgeRating",
  format: "Format",
  manga: "Manga",
  blackAndWhite: "BlackAndWhite",
  mainCharacterOrTeam: "MainCharacterOrTeam",
  notes: "Notes",
  review: "Review",
  communityRating: "CommunityRating",
  web: "Web",
  scanInformation: "ScanInformation",
};

const LIST_ELEMENTS: Record<string, string> = {
  subjects: "Genre",
  storyArcs: "StoryArc",
  storyArcNumbers: "StoryArcNumber",
  teams: "Teams",
  locations: "Locations",
  characters: "Characters",
  tags: "Tags",
};

function xml(value: unknown): string {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&apos;");
}

/** Serializes the parsed ComicInfo v2 snapshot into portable XML. Values are
 * escaped and unknown JSON fields are deliberately omitted from XML output. */
export function serializeComicInfoXml(
  metadata: Record<string, unknown>,
): string {
  const lines = ['<?xml version="1.0" encoding="UTF-8"?>', "<ComicInfo>"];
  for (const [key, element] of Object.entries(ELEMENTS)) {
    const value = metadata[key];
    if (value !== undefined && value !== null && value !== "")
      lines.push(`  <${element}>${xml(value)}</${element}>`);
  }
  const credits = Array.isArray(metadata.creatorCredits)
    ? metadata.creatorCredits
    : [];
  for (const role of [
    "writer",
    "penciller",
    "inker",
    "colorist",
    "letterer",
    "coverartist",
    "editor",
    "translator",
  ]) {
    const names = credits.flatMap((entry) => {
      if (!entry || typeof entry !== "object") return [];
      const credit = entry as Record<string, unknown>;
      return credit.role === role && typeof credit.name === "string"
        ? [credit.name]
        : [];
    });
    if (names.length) {
      const element =
        role === "coverartist"
          ? "CoverArtist"
          : role[0]!.toUpperCase() + role.slice(1);
      lines.push(`  <${element}>${xml(names.join(", "))}</${element}>`);
    }
  }
  for (const [key, element] of Object.entries(LIST_ELEMENTS)) {
    const values = metadata[key];
    if (Array.isArray(values) && values.length)
      lines.push(
        `  <${element}>${xml(values.filter((value) => typeof value === "string").join(", "))}</${element}>`,
      );
  }
  if (Array.isArray(metadata.pages) && metadata.pages.length) {
    lines.push("  <Pages>");
    for (const raw of metadata.pages) {
      if (!raw || typeof raw !== "object") continue;
      const page = raw as Record<string, unknown>;
      const attributes: string[] = [];
      for (const [key, attr] of [
        ["image", "Image"],
        ["imageSize", "ImageSize"],
        ["imageWidth", "ImageWidth"],
        ["imageHeight", "ImageHeight"],
        ["type", "Type"],
        ["bookmark", "Bookmark"],
      ] as const) {
        const value = page[key];
        if (
          (typeof value === "number" &&
            Number.isSafeInteger(value) &&
            value >= 0) ||
          (typeof value === "string" && value)
        )
          attributes.push(`${attr}="${xml(value)}"`);
      }
      if (attributes.length) lines.push(`    <Page ${attributes.join(" ")}/>`);
    }
    lines.push("  </Pages>");
  }
  lines.push("</ComicInfo>", "");
  return lines.join("\n");
}
import {
  DOMParser,
  XMLSerializer,
  type Element as XmlElement,
  type Node as XmlNode,
} from "@xmldom/xmldom";

/** Merges known metadata into the existing document so provider-supported
 * fields change while unknown ComicInfo extensions and page attributes survive. */
export function mergeComicInfoXml(
  existingXml: string,
  metadata: Record<string, unknown>,
): string {
  if (/<!\s*(?:DOCTYPE|ENTITY)\b/i.test(existingXml))
    throw new Error("ComicInfo declarations are not supported");
  const errors: string[] = [];
  const document = new DOMParser({
    onError: (_level, message) => errors.push(message),
  }).parseFromString(existingXml, "application/xml");
  const root = document.documentElement;
  if (errors.length || root?.tagName !== "ComicInfo")
    throw new Error("ComicInfo XML is malformed");
  const setText = (elementName: string, value: unknown) => {
    if (value === undefined || value === null || value === "") return;
    let element = Array.from(root.childNodes as unknown as XmlNode[]).find(
      (node) =>
        node.nodeType === 1 && (node as XmlElement).tagName === elementName,
    ) as XmlElement | undefined;
    if (!element) {
      element = document.createElement(elementName);
      root.appendChild(element);
    }
    element.textContent = String(value);
  };
  for (const [key, element] of Object.entries(ELEMENTS))
    setText(element, metadata[key]);
  for (const [key, element] of Object.entries(LIST_ELEMENTS)) {
    const values = metadata[key];
    if (Array.isArray(values) && values.length)
      setText(
        element,
        values.filter((value) => typeof value === "string").join(", "),
      );
  }
  const credits = Array.isArray(metadata.creatorCredits)
    ? metadata.creatorCredits
    : [];
  for (const role of [
    "writer",
    "penciller",
    "inker",
    "colorist",
    "letterer",
    "coverartist",
    "editor",
    "translator",
  ]) {
    const names = credits.flatMap((entry) => {
      if (!entry || typeof entry !== "object") return [];
      const credit = entry as Record<string, unknown>;
      return credit.role === role && typeof credit.name === "string"
        ? [credit.name]
        : [];
    });
    if (names.length)
      setText(
        role === "coverartist"
          ? "CoverArtist"
          : role[0]!.toUpperCase() + role.slice(1),
        names.join(", "),
      );
  }
  if (Array.isArray(metadata.pages) && metadata.pages.length) {
    let pages = Array.from(root.childNodes as unknown as XmlNode[]).find(
      (node) => node.nodeType === 1 && (node as XmlElement).tagName === "Pages",
    ) as XmlElement | undefined;
    if (!pages) {
      pages = document.createElement("Pages");
      root.appendChild(pages);
    }
    for (const raw of metadata.pages) {
      if (!raw || typeof raw !== "object") continue;
      const page = raw as Record<string, unknown>;
      const imageIndex = page.image;
      if (imageIndex === undefined || imageIndex === null) continue;
      let element = Array.from(pages.childNodes as unknown as XmlNode[]).find(
        (node) =>
          node.nodeType === 1 &&
          (node as XmlElement).getAttribute("Image") === String(imageIndex),
      ) as XmlElement | undefined;
      if (!element) {
        element = document.createElement("Page");
        pages.appendChild(element);
      }
      for (const [key, attr] of [
        ["image", "Image"],
        ["imageSize", "ImageSize"],
        ["imageWidth", "ImageWidth"],
        ["imageHeight", "ImageHeight"],
        ["type", "Type"],
        ["bookmark", "Bookmark"],
      ] as const) {
        const value = page[key];
        if (value !== undefined && value !== null)
          element.setAttribute(attr, String(value));
      }
    }
  }
  return new XMLSerializer().serializeToString(document);
}
