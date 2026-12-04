import { createReadStream } from "node:fs";
import { DOMParser } from "@xmldom/xmldom";
import { ArchiveSafetyError } from "../archive.js";
import { formatCandidate } from "../../../../shared/media-formats.js";

export async function inspectCompanion(
  file: string,
  filename: string,
  signal: AbortSignal,
) {
  const candidate = formatCandidate(filename);
  if (
    !candidate ||
    !["artwork", "metadata", "grouping", "playlist", "subtitle"].includes(
      candidate.role,
    )
  )
    throw new ArchiveSafetyError("Unsupported companion");
  let size = 0;
  const parts: Buffer[] = [];
  for await (const chunk of createReadStream(file, { signal })) {
    size += chunk.length;
    if (size > 8 * 1024 * 1024)
      throw new ArchiveSafetyError("Companion size limit");
    parts.push(chunk as Buffer);
  }
  const data = Buffer.concat(parts);
  let metadata: unknown;
  if (candidate.role === "artwork") {
    const good =
      candidate.id === "png"
        ? data
            .subarray(0, 8)
            .equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))
        : candidate.id === "webp"
          ? data.toString("ascii", 0, 4) === "RIFF" &&
            data.toString("ascii", 8, 12) === "WEBP"
          : data[0] === 255 && data[1] === 216 && data[2] === 255;
    if (!good) throw new ArchiveSafetyError("Invalid artwork signature");
  } else {
    let text: string;
    try {
      text = new TextDecoder("utf-8", { fatal: true }).decode(data);
    } catch {
      throw new ArchiveSafetyError("Invalid companion text");
    }
    if (candidate.id === "json") {
      try {
        metadata = JSON.parse(text);
      } catch {
        throw new ArchiveSafetyError("Invalid JSON sidecar");
      }
    } else if (["opf", "nfo", "comicinfo.xml"].includes(candidate.id)) {
      if (/<!DOCTYPE|<!ENTITY/i.test(text))
        throw new ArchiveSafetyError("Unsafe sidecar XML");
      try {
        new DOMParser({
          onError() {
            throw new Error("Invalid XML");
          },
        }).parseFromString(text, "text/xml");
      } catch {
        throw new ArchiveSafetyError("Invalid sidecar XML");
      }
      metadata = { xml: text };
    } else metadata = { text };
  }
  return {
    format: "companion",
    extension: candidate.id === "comicinfo.xml" ? "xml" : candidate.id,
    role: candidate.role,
    mediaType:
      candidate.role === "artwork"
        ? `image/${candidate.id === "jpg" ? "jpeg" : candidate.id}`
        : candidate.id === "json"
          ? "application/json"
          : "application/octet-stream",
    metadata,
  };
}
