import { z } from "zod";
import {
  playbackManifestSchema,
  type PlaybackManifest,
} from "@shared/playback";
import type { PlaybackState } from "./context/playbackReducer";

const savedQueueSchema = z
  .object({
    ids: z.array(z.string().uuid()).min(1).max(500),
    index: z.number().int().nonnegative(),
  })
  .refine((value) => value.index < value.ids.length);
export type SavedQueue = z.infer<typeof savedQueueSchema>;

export function queueSnapshot(
  state: Pick<PlaybackState, "queue" | "queueIndex">,
): SavedQueue | null {
  if (
    !state.queue.every(
      (item) =>
        item.subject.type === "track" && !item.downloadId && !item.offlineOnly,
    )
  )
    return null;
  return (
    savedQueueSchema.safeParse({
      ids: state.queue.map((item) => item.representationId),
      index: state.queueIndex,
    }).data ?? null
  );
}

export function readQueue(key: string): SavedQueue | null {
  try {
    return savedQueueSchema.parse(
      JSON.parse(localStorage.getItem(key) ?? "null"),
    );
  } catch {
    return null;
  }
}

// Fetch authorized manifests in small batches. Do not replace a playing queue
// if any representation was removed or is no longer accessible.
export async function loadQueue(
  saved: SavedQueue,
  load: (id: string) => Promise<unknown>,
) {
  const result: PlaybackManifest[] = [];
  for (let i = 0; i < saved.ids.length; i += 4) {
    const batch = await Promise.all(
      saved.ids.slice(i, i + 4).map(async (id) => {
        const data = playbackManifestSchema.parse(await load(id));
        if (
          data.representationId !== id ||
          data.subject.type !== "track" ||
          data.mediaKind !== "audio"
        )
          throw Error("Unexpected track");
        return { ...data, sessionMode: "persistent" as const };
      }),
    );
    result.push(...batch);
  }
  return result;
}
