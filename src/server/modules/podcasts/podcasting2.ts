import { outboundFetch } from "../metadata/outbound-fetch.js";
import type {
  PodcastChapter,
  PodcastTranscriptCue,
  PodcastTranscriptLink,
} from "../../../shared/podcast-domain.js";

export const MAX_CHAPTERS_BYTES = 1 * 1024 * 1024;
export const MAX_TRANSCRIPT_BYTES = 4 * 1024 * 1024;

/** Parse Podcasting 2.0 JSON Chapters (`application/json+chapters`). */
export function parsePodcastJsonChapters(raw: string): PodcastChapter[] {
  const parsed = JSON.parse(raw) as {
    chapters?: Array<{
      startTime?: unknown;
      endTime?: unknown;
      title?: unknown;
      img?: unknown;
      url?: unknown;
      toc?: unknown;
    }>;
  };
  if (!parsed || !Array.isArray(parsed.chapters)) return [];
  const out: PodcastChapter[] = [];
  for (const ch of parsed.chapters) {
    const startTime = Number(ch.startTime);
    if (!Number.isFinite(startTime) || startTime < 0) continue;
    const title =
      typeof ch.title === "string" && ch.title.trim()
        ? ch.title.trim()
        : `Chapter ${out.length + 1}`;
    const endTime =
      ch.endTime !== undefined && Number.isFinite(Number(ch.endTime))
        ? Number(ch.endTime)
        : undefined;
    const img =
      typeof ch.img === "string" && /^https?:\/\//i.test(ch.img.trim())
        ? ch.img.trim()
        : undefined;
    const url =
      typeof ch.url === "string" && /^https?:\/\//i.test(ch.url.trim())
        ? ch.url.trim()
        : undefined;
    out.push({
      startTime,
      ...(endTime !== undefined ? { endTime } : {}),
      title,
      ...(img ? { img } : {}),
      ...(url ? { url } : {}),
      ...(typeof ch.toc === "boolean" ? { toc: ch.toc } : {}),
    });
  }
  out.sort((a, b) => a.startTime - b.startTime);
  return out;
}

function parseTimestamp(ts: string): number | null {
  const clean = ts.trim().replace(",", ".");
  const parts = clean.split(":").map((p) => Number.parseFloat(p));
  if (parts.some((n) => Number.isNaN(n))) return null;
  if (parts.length === 3) return parts[0]! * 3600 + parts[1]! * 60 + parts[2]!;
  if (parts.length === 2) return parts[0]! * 60 + parts[1]!;
  return null;
}

/** Parse WebVTT or SRT subtitle/transcript content into normalized cues. */
export function parseVttOrSrtTranscript(raw: string): PodcastTranscriptCue[] {
  const normalized = raw.replace(/\r\n/g, "\n").replace(/\r/g, "\n");
  const blocks = normalized.split(/\n{2,}/);
  const cues: PodcastTranscriptCue[] = [];

  for (const block of blocks) {
    const lines = block
      .split("\n")
      .map((l) => l.trim())
      .filter(Boolean);
    if (lines.length === 0) continue;
    if (lines[0]?.startsWith("WEBVTT") || lines[0]?.startsWith("NOTE")) {
      continue;
    }

    const arrowIdx = lines.findIndex((l) => l.includes("-->"));
    if (arrowIdx < 0) continue;

    const timeLine = lines[arrowIdx]!;
    const [startRaw, endRaw] = timeLine.split("-->").map((s) => s.trim());
    const startSeconds = startRaw
      ? parseTimestamp(startRaw.split(" ")[0]!)
      : null;
    const endSeconds = endRaw ? parseTimestamp(endRaw.split(" ")[0]!) : null;
    if (startSeconds === null) continue;

    const textLines = lines.slice(arrowIdx + 1);
    if (textLines.length === 0) continue;

    let rawText = textLines.join(" ").trim();
    let speaker: string | undefined;

    // Extract WebVTT `<v Speaker Name>Text` voice tag if present
    const voiceMatch = /^<v\s+([^>]+)>(.*)$/i.exec(rawText);
    if (voiceMatch) {
      speaker = voiceMatch[1]!.trim();
      rawText = voiceMatch[2]!.replace(/<\/v>/gi, "").trim();
    }
    // Strip remaining HTML/WebVTT tags safely
    const text = rawText.replace(/<[^>]+>/g, "").trim();
    if (!text) continue;

    cues.push({
      startSeconds,
      ...(endSeconds !== null ? { endSeconds } : {}),
      ...(speaker ? { speaker } : {}),
      text,
    });
  }

  cues.sort((a, b) => a.startSeconds - b.startSeconds);
  return cues;
}

/** Parse Podcasting 2.0 JSON transcript (`application/json`). */
export function parseJsonTranscript(raw: string): PodcastTranscriptCue[] {
  const parsed = JSON.parse(raw) as {
    segments?: Array<{
      startTime?: unknown;
      endTime?: unknown;
      speaker?: unknown;
      body?: unknown;
      text?: unknown;
    }>;
  };
  if (!parsed || !Array.isArray(parsed.segments)) return [];
  const cues: PodcastTranscriptCue[] = [];
  for (const seg of parsed.segments) {
    const startSeconds = Number(seg.startTime);
    const text = String(seg.body ?? seg.text ?? "").trim();
    if (!Number.isFinite(startSeconds) || !text) continue;
    const endSeconds =
      seg.endTime !== undefined && Number.isFinite(Number(seg.endTime))
        ? Number(seg.endTime)
        : undefined;
    const speaker =
      typeof seg.speaker === "string" && seg.speaker.trim()
        ? seg.speaker.trim()
        : undefined;
    cues.push({
      startSeconds,
      ...(endSeconds !== undefined ? { endSeconds } : {}),
      ...(speaker ? { speaker } : {}),
      text,
    });
  }
  cues.sort((a, b) => a.startSeconds - b.startSeconds);
  return cues;
}

export function selectBestTranscriptLink(
  links: PodcastTranscriptLink[],
): PodcastTranscriptLink | null {
  if (links.length === 0) return null;
  const priority = [
    "application/json",
    "text/vtt",
    "application/srt",
    "application/x-subrip",
    "text/srt",
    "text/plain",
  ];
  for (const mime of priority) {
    const match = links.find((l) => l.type.toLowerCase().includes(mime));
    if (match) return match;
  }
  return links[0]!;
}

export async function fetchPodcastChapters(
  chaptersUrl: string,
  authHeaders?: Record<string, string>,
): Promise<PodcastChapter[]> {
  const res = await outboundFetch(chaptersUrl, {
    maxBytes: MAX_CHAPTERS_BYTES,
    maxRedirects: 3,
    headers: {
      Accept: "application/json+chapters, application/json",
      ...authHeaders,
    },
  });
  if (res.status < 200 || res.status >= 300) {
    throw new Error(`Chapters fetch failed: HTTP ${res.status}`);
  }
  return parsePodcastJsonChapters(res.body);
}

export async function fetchPodcastTranscript(
  link: PodcastTranscriptLink,
  authHeaders?: Record<string, string>,
): Promise<{ cues: PodcastTranscriptCue[]; plainText: string }> {
  const res = await outboundFetch(link.url, {
    maxBytes: MAX_TRANSCRIPT_BYTES,
    maxRedirects: 3,
    headers: authHeaders,
  });
  if (res.status < 200 || res.status >= 300) {
    throw new Error(`Transcript fetch failed: HTTP ${res.status}`);
  }
  const mime = link.type.toLowerCase();
  let cues: PodcastTranscriptCue[] = [];
  if (mime.includes("json")) {
    cues = parseJsonTranscript(res.body);
  } else if (
    mime.includes("vtt") ||
    mime.includes("srt") ||
    mime.includes("subrip")
  ) {
    cues = parseVttOrSrtTranscript(res.body);
  }
  const plainText =
    cues.length > 0
      ? cues
          .map((c) => (c.speaker ? `${c.speaker}: ${c.text}` : c.text))
          .join("\n")
      : res.body.trim();
  return { cues, plainText };
}
