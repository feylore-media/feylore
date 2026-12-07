import { open, readdir, mkdtemp, rm, lstat } from "node:fs/promises";
import { join } from "node:path";
import { createHash } from "node:crypto";
import { markup, ctcAlign } from "@storyteller/align";
import {
  decodeEmissionsHeader,
  frameByteRange,
} from "@storyteller/ghost-story";
import { Epub, parse, serialize } from "@storyteller/epub";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { posix } from "node:path";

// CTC frame boundaries may round the final clip a fraction past EOF.
// Clamp only sub-frame overruns against the real recording before EPUBCheck.
async function finishClips(output, tracks, evidence) {
  const durations = new Map();
  for (const [index, track] of evidence.entries()) {
    const name = String(index + 1).padStart(4, "0") + "." + track.extension;
    const { stdout } = await promisify(execFile)(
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
        join(tracks, name),
      ],
      { timeout: 20000, maxBuffer: 8192 },
    );
    durations.set(name, Number(stdout.trim()));
  }
  const book = await Epub.from(output);
  try {
    let changed = false;
    for (const item of Object.values(await book.getManifest())) {
      if (item.mediaType !== "application/smil+xml") continue;
      const xml = parse(
        await book.readItemContents(item.id, "utf-8"),
        "application/xml",
      );
      let modified = false;
      for (const audio of Array.from(
        xml.getElementsByTagNameNS("http://www.w3.org/ns/SMIL", "audio"),
      )) {
        const duration = durations.get(
          posix.basename(audio.getAttribute("src") ?? ""),
        );
        const end = Number.parseFloat(audio.getAttribute("clipEnd"));
        if (
          Number.isFinite(duration) &&
          end > duration &&
          end - duration <= 0.02 &&
          Number.parseFloat(audio.getAttribute("clipBegin")) < duration
        ) {
          audio.setAttribute(
            "clipEnd",
            (Math.floor(duration * 1000) / 1000).toFixed(3) + "s",
          );
          modified = true;
        }
      }
      if (modified) {
        await book.writeItemContents(item.id, serialize(xml), "utf-8");
        changed = true;
      }
    }
    if (changed) await book.saveAndClose();
  } finally {
    book.discardAndClose();
  }
}

// The task owner supplies digests from verified artifacts and stages tracks
// under ordered numeric names. Both upstream stages pair tracks by basename.
async function verify(file, digest, emissions) {
  if (!(await lstat(file)).isFile()) throw new Error("invalid_artifact");
  const handle = await open(file, "r");
  try {
    const stat = await handle.stat();
    if (!stat.isFile() || !stat.size) throw new Error("invalid_artifact");
    if (emissions) {
      const header = await decodeEmissionsHeader(async (start, end) => {
        if (
          start < 0 ||
          end < start ||
          end > stat.size ||
          end - start > 1024 * 1024
        )
          throw new Error("invalid_emissions_header");
        const bytes = Buffer.alloc(end - start);
        const result = await handle.read(bytes, 0, bytes.length, start);
        if (result.bytesRead !== bytes.length)
          throw new Error("incomplete_emissions");
        return bytes;
      });
      if (
        header.tokenizer ||
        header.numFrames < 1 ||
        header.classes < 2 ||
        header.classes > 4096 ||
        header.blankIndex >= header.classes ||
        !(header.secondsPerFrame > 0) ||
        !Number.isFinite(header.secondsPerFrame) ||
        frameByteRange(header)[1] !== stat.size
      )
        throw new Error("incompatible_emissions");
    }
    const hash = createHash("sha256");
    for await (const bytes of handle.createReadStream({
      start: 0,
      autoClose: false,
    }))
      hash.update(bytes);
    if (hash.digest("hex") !== digest)
      throw new Error("artifact_digest_mismatch");
  } finally {
    await handle.close();
  }
}

export async function verifyEvidence({ tracks, emissions, evidence }) {
  const names = await readdir(tracks);
  const files = await readdir(emissions);
  if (!evidence.length || names.length !== evidence.length)
    throw new Error("track_count_mismatch");
  const expected = new Set();
  for (const [index, item] of evidence.entries()) {
    const stem = String(index + 1).padStart(4, "0");
    const name = stem + "." + item.extension;
    if (
      !/^(mp3|m4a|m4b|aac|ogg|opus|flac|wav)$/.test(item.extension) ||
      !names.includes(name)
    )
      throw new Error("track_order_mismatch");
    expected.add(stem + ".emissions");
    expected.add(stem + ".identity");
    await verify(join(tracks, name), item.audioSha256, false);
    await verify(
      join(emissions, stem + ".emissions"),
      item.emissionsSha256,
      true,
    );
  }
  if (files.some((name) => !expected.has(name)))
    throw new Error("unexpected_emissions_file");
}

export async function alignVerified({
  source,
  tracks,
  emissions,
  evidence,
  workspace,
  language,
  granularity,
}) {
  await verifyEvidence({ tracks, emissions, evidence });
  const epub = await Epub.from(source);
  try {
    if (
      Object.values(await epub.getManifest()).some((item) => item.mediaOverlay)
    )
      return { outcome: "existing-overlays" };
  } finally {
    epub.discardAndClose();
  }
  const directory = await mkdtemp(join(workspace, "ctc-"));
  const marked = join(directory, "marked.epub");
  const output = join(directory, "aligned.epub");
  const options = { granularity, primaryLocale: new Intl.Locale(language) };
  try {
    await markup(source, marked, options);
    await ctcAlign(marked, output, emissions, tracks, {
      ...options,
      outFormat: "epub",
      dropUnread: false,
      autoExclude: false,
    });
    await rm(marked);
    await finishClips(output, tracks, evidence);
    return { outcome: "generated", output };
  } catch (error) {
    await rm(directory, { recursive: true, force: true });
    throw error;
  }
}

if (process.send) {
  process.on("disconnect", () => process.exit(1));
  process.once("message", async (request) => {
    try {
      if (request.verifyOnly) {
        await verifyEvidence(request);
        process.send({ outcome: "verified" });
      } else process.send(await alignVerified(request));
    } catch {
      process.send({ outcome: "failed" });
    } finally {
      process.disconnect();
    }
  });
}
