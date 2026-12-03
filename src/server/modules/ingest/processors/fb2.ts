import { createReadStream } from "node:fs";
import { DOMParser } from "@xmldom/xmldom";
import { ArchiveSafetyError } from "../archive.js";

export async function extractFb2(file: string, signal: AbortSignal) {
  const buffers: Buffer[] = [];
  let size = 0;
  for await (const chunk of createReadStream(file, { signal })) {
    size += chunk.length;
    if (size > 8 * 1024 * 1024)
      throw new ArchiveSafetyError("FB2 XML size limit");
    buffers.push(chunk as Buffer);
  }
  signal.throwIfAborted();
  const bytes = Buffer.concat(buffers);
  const encoding =
    bytes[0] === 255 && bytes[1] === 254
      ? "utf-16le"
      : bytes[0] === 254 && bytes[1] === 255
        ? "utf-16be"
        : "utf-8";
  let xml: string;
  try {
    xml = new TextDecoder(encoding, { fatal: true }).decode(bytes);
  } catch {
    throw new ArchiveSafetyError("Unsupported FB2 encoding");
  }
  if (/<!DOCTYPE|<!ENTITY/i.test(xml))
    throw new ArchiveSafetyError("Unsafe FB2 XML");
  let doc;
  try {
    doc = new DOMParser({
      onError() {
        throw new ArchiveSafetyError("Invalid FB2 XML");
      },
    }).parseFromString(xml, "text/xml");
  } catch {
    throw new ArchiveSafetyError("Invalid FB2 XML");
  }
  const ns = "http://www.gribuser.ru/xml/fictionbook/2.0";
  if (
    doc.documentElement?.localName !== "FictionBook" ||
    doc.documentElement.namespaceURI !== ns ||
    !doc.getElementsByTagNameNS(ns, "body").length
  )
    throw new ArchiveSafetyError("Invalid FictionBook publication");
  const info = doc.getElementsByTagNameNS(ns, "title-info")[0];
  const text = (name: string) =>
    info?.getElementsByTagNameNS(ns, name)[0]?.textContent?.trim() || undefined;
  const title = text("book-title");
  if (!title) throw new ArchiveSafetyError("Missing FictionBook title");
  const authors = Array.from(info!.getElementsByTagNameNS(ns, "author"))
    .map((author) => {
      const part = (name: string) =>
        author.getElementsByTagNameNS(ns, name)[0]?.textContent?.trim();
      return (
        [part("first-name"), part("middle-name"), part("last-name")]
          .filter(Boolean)
          .join(" ") || part("nickname")
      );
    })
    .filter((name): name is string => !!name);
  const isbn = doc
    .getElementsByTagNameNS(ns, "publish-info")[0]
    ?.getElementsByTagNameNS(ns, "isbn")[0]
    ?.textContent?.trim();
  return {
    title,
    authors,
    subjects: Array.from(info!.getElementsByTagNameNS(ns, "genre"))
      .map((e) => e.textContent?.trim())
      .filter(Boolean),
    language: text("lang"),
    description: text("annotation"),
    identifiers: isbn ? [{ scheme: "isbn", value: isbn }] : [],
    provenance: "embedded.fb2",
    embeddedMetadata: "completed",
  };
}
