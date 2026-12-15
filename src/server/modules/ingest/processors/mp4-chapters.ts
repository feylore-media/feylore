import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { z } from "zod";
import { ArchiveSafetyError } from "../archive.js";

const probe = promisify(execFile);
const chapterProbe = z.object({
  format: z.object({ duration: z.coerce.number().finite().positive() }),
  chapters: z
    .array(
      z.object({
        start_time: z.coerce.number().finite(),
        end_time: z.coerce.number().finite(),
        tags: z.object({ title: z.string().max(4096).optional() }).optional(),
      }),
    )
    .max(10000),
});

/** MP4 chapter tracks may precede or follow mdat and pack many samples in one
 * chunk. FFprobe already ships in the supported runtime and handles both. */
export async function readMp4Chapters(file: string, signal: AbortSignal) {
  signal.throwIfAborted();
  const { stdout } = await probe(
    "ffprobe",
    [
      "-v",
      "error",
      "-protocol_whitelist",
      "file",
      "-enable_drefs",
      "0",
      "-show_entries",
      "format=duration:chapter=start_time,end_time:chapter_tags=title",
      "-of",
      "json",
      file,
    ],
    { signal, timeout: 20000, maxBuffer: 2 * 1024 * 1024, windowsHide: true },
  );
  signal.throwIfAborted();
  const result = chapterProbe.safeParse(JSON.parse(stdout));
  if (!result.success)
    throw new ArchiveSafetyError("Invalid MP4 chapter metadata");
  const {
    chapters,
    format: { duration },
  } = result.data;
  const ordered = chapters
    .filter(
      (chapter) =>
        chapter.start_time >= 0 &&
        chapter.start_time < duration &&
        chapter.end_time > chapter.start_time,
    )
    .sort((a, b) => a.start_time - b.start_time)
    .filter(
      (chapter, index, all) =>
        !index || chapter.start_time !== all[index - 1]!.start_time,
    );
  return {
    durationSeconds: duration,
    chapters: ordered.map((chapter, index) => ({
      title: chapter.tags?.title ?? "",
      startSeconds: chapter.start_time,
      endSeconds: Math.min(
        chapter.end_time,
        ordered[index + 1]?.start_time ?? duration,
        duration,
      ),
    })),
  };
}
