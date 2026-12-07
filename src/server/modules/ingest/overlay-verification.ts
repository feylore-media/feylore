import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { DOMParser } from "@xmldom/xmldom";
import type { AppConfig } from "../../config.js";
import {
  inspectArchive,
  readArchiveEntry,
  hashArchiveEntry,
} from "./archive.js";

const probe = promisify(execFile);
// Inspect the generated package. EPUBCheck verifies manifest associations
// and text references, while actual media durations come from source bytes.
export async function verifyGeneratedClips(
  file: string,
  tracks: string,
  evidence: readonly { extension: string; audioSha256: string }[],
  config: AppConfig,
  signal: AbortSignal,
) {
  const entries = await inspectArchive(file, config, {
    publicationMembers: true,
    signal,
  });
  const durations = new Map<string, number>();
  const byHash = new Map<string, number>();
  for (const [index, track] of evidence.entries()) {
    const filename = String(index + 1).padStart(4, "0") + "." + track.extension;
    const { stdout } = await probe(
      "ffprobe",
      [
        "-v",
        "error",
        "-protocol_whitelist",
        "file",
        "-show_entries",
        "format=duration",
        "-of",
        "default=noprint_wrappers=1:nokey=1",
        path.join(tracks, filename),
      ],
      { timeout: 20000, maxBuffer: 8192, signal, windowsHide: true },
    );
    const duration = Number(stdout.trim());
    if (!Number.isFinite(duration) || duration <= 0)
      throw new Error("invalid_audio_duration");
    byHash.set(track.audioSha256, duration);
  }
  let clips = 0;
  for (const entry of entries.filter((e) =>
    e.name.toLowerCase().endsWith(".smil"),
  )) {
    const xml = await readArchiveEntry(file, entry, 8 * 1024 ** 2, signal);
    if (/<!DOCTYPE|<!ENTITY/i.test(xml)) throw new Error("invalid_overlay_xml");
    const doc = new DOMParser().parseFromString(xml, "application/xml");
    for (const par of Array.from(
      doc.getElementsByTagNameNS("http://www.w3.org/ns/SMIL", "par"),
    )) {
      const audio = par.getElementsByTagNameNS(
        "http://www.w3.org/ns/SMIL",
        "audio",
      )[0];
      const text = par.getElementsByTagNameNS(
        "http://www.w3.org/ns/SMIL",
        "text",
      )[0];
      if (!audio || !text?.getAttribute("src")?.includes("#"))
        throw new Error("missing_overlay_reference");
      const name = path.posix.join(
        path.posix.dirname(entry.name),
        decodeURIComponent(audio.getAttribute("src") ?? ""),
      );
      if (!durations.has(name)) {
        const media = entries.find((e) => e.name === name);
        if (!media) throw new Error("missing_overlay_audio");
        const hash = await hashArchiveEntry(file, media, signal);
        const duration = byHash.get(hash);
        if (!duration) throw new Error("embedded_audio_changed");
        durations.set(name, duration);
      }
      const times = ["clipBegin", "clipEnd"].map((attribute) => {
        const time = audio.getAttribute(attribute) ?? "";
        if (!/^\d+(?:\.\d+)?s$/.test(time))
          throw new Error("unexpected_generated_clock");
        return Number(time.slice(0, -1));
      });
      if (times[1]! <= times[0]! || times[1]! > durations.get(name)! + 0.001)
        throw new Error("overlay_clip_out_of_bounds");
      clips++;
    }
  }
  if (!clips) throw new Error("missing_overlay_clips");
  return clips;
}
