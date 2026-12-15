import { downloadManager } from "../downloads/manager";
import type { PlaybackManifest } from "@shared/playback";

export function sidecars(
  item: PlaybackManifest & { downloadId?: string; offlineOnly?: boolean },
) {
  if (item.offlineOnly && !item.downloadId) return [];
  return (
    item.companions?.filter(
      (c) =>
        c.role === "subtitle" && c.url === `/api/v1/files/${c.fileId}/content`,
    ) ?? []
  );
}

export function asWebVtt(raw: string) {
  const text = raw
    .replace(/^\uFEFF/, "")
    .replace(/\r\n?/g, "\n")
    .trim();
  if (/^WEBVTT(?:[ \t]|\n)/.test(text)) return text;
  const time =
    /^(\d{2}:\d{2}:\d{2}),(\d{3})[ \t]+-->[ \t]+(\d{2}:\d{2}:\d{2}),(\d{3})/gm;
  if (!time.test(text)) throw Error("Unsupported subtitle format");
  return "WEBVTT\n\n" + text.replace(time, "$1.$2 --> $3.$4");
}

export async function subtitleBlob(
  url: string,
  signal: AbortSignal,
  cached = false,
) {
  signal.throwIfAborted();
  const response = cached
    ? await downloadManager.getCachedResponse(url)
    : await fetch(url, {
        signal,
        redirect: "error",
        mode: "same-origin",
      });
  if (!response) throw Error("Missing local subtitles");
  const reader = response.body?.getReader();
  if (!reader || !response.ok) throw Error("Missing subtitles");
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let bytes = 0,
    text = "";
  try {
    while (true) {
      signal.throwIfAborted();
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.length;
      if (bytes > 2 * 1024 * 1024) throw Error("Subtitle too large");
      text += decoder.decode(value, { stream: true });
    }
    return new Blob([asWebVtt(text + decoder.decode())], { type: "text/vtt" });
  } finally {
    await reader.cancel().catch(() => {});
  }
}
