import { DOMParser } from "@xmldom/xmldom";
import { ArchiveSafetyError } from "../archive.js";
import { titleFromPath } from "../../../../shared/subject.js";

export function parseComicInfo(xml: string, filename: string) {
  if (
    Buffer.byteLength(xml) > 8 * 1024 * 1024 ||
    /<!DOCTYPE|<!ENTITY/i.test(xml)
  )
    throw new ArchiveSafetyError("Unsafe ComicInfo XML");
  const doc = new DOMParser({
    onError() {
      throw new ArchiveSafetyError("Invalid ComicInfo XML");
    },
  }).parseFromString(xml, "text/xml");
  if (doc.documentElement?.tagName !== "ComicInfo")
    throw new ArchiveSafetyError("Missing ComicInfo root");
  const text = (name: string) =>
    doc.documentElement!.getElementsByTagName(name)[0]?.textContent?.trim() ||
    undefined;
  return {
    title: text("Title") ?? titleFromPath(filename),
    authors: (text("Writer") ?? text("Penciller") ?? "")
      .split(",")
      .map((v) => v.trim())
      .filter(Boolean),
    subjects: (text("Genre") ?? "")
      .split(",")
      .map((v) => v.trim())
      .filter(Boolean),
    series: text("Series"),
    seriesNumber: text("Number"),
    publisher: text("Publisher"),
    description: text("Summary"),
    language: text("LanguageISO"),
    identifiers: text("GTIN") ? [{ scheme: "isbn", value: text("GTIN")! }] : [],
    provenance: "embedded.comicinfo",
    embeddedMetadata: "completed",
  };
}
