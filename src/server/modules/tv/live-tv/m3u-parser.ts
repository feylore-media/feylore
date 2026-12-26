import type {
  LiveTvMediaKind,
  LiveTvStreamFormat,
} from "../../../../shared/live-tv-channels.js";

export interface M3uChannelEntry {
  name: string;
  channelNumber?: number | null;
  groupTitle?: string;
  logoUrl?: string;
  streamUrl: string;
  tvgId?: string;
  tvgName?: string;
  mediaKind: LiveTvMediaKind;
  streamFormat: LiveTvStreamFormat;
  catchupMode?: string | null;
  catchupDays?: number | null;
  catchupSource?: string | null;
}

export interface ParsedM3uDocument {
  headerEpgUrl: string | null;
  entries: M3uChannelEntry[];
}

function readAttribute(line: string, key: string): string | undefined {
  const escaped = key.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const quoted = line.match(new RegExp(`(?:^|\\s)${escaped}="([^"]*)"`, "i"));
  if (quoted) return quoted[1]?.trim() || undefined;
  const singleQuoted = line.match(
    new RegExp(`(?:^|\\s)${escaped}='([^']*)'`, "i"),
  );
  if (singleQuoted) return singleQuoted[1]?.trim() || undefined;
  return undefined;
}

export function classifyLiveStream(input: {
  streamUrl: string;
  radioAttr?: string;
  groupTitle?: string;
}): { mediaKind: LiveTvMediaKind; streamFormat: LiveTvStreamFormat } {
  const lowerUrl = input.streamUrl.toLowerCase();
  const pathPart = lowerUrl.split("?")[0] ?? lowerUrl;
  const isRadioAttr =
    input.radioAttr?.toLowerCase() === "true" || input.radioAttr === "1";
  const isAudioExt = /\.(mp3|aac|ogg|opus|flac|m4a)$/i.test(pathPart);
  const isRadioGroup = input.groupTitle
    ? /\bradio\b/i.test(input.groupTitle)
    : false;

  const mediaKind: LiveTvMediaKind =
    isRadioAttr || isAudioExt || isRadioGroup ? "audio" : "video";

  if (pathPart.endsWith(".m3u8") || lowerUrl.includes(".m3u8?")) {
    return { mediaKind, streamFormat: "hls" };
  }
  if (isAudioExt || (mediaKind === "audio" && !pathPart.endsWith(".ts"))) {
    return { mediaKind, streamFormat: "audio" };
  }
  if (
    pathPart.endsWith(".ts") ||
    lowerUrl.includes(".ts?") ||
    lowerUrl.includes("output=ts") ||
    lowerUrl.includes("output=mpegts")
  ) {
    return { mediaKind, streamFormat: "mpegts" };
  }
  return { mediaKind, streamFormat: "unknown" };
}

export function parseM3uDocument(content: string): ParsedM3uDocument {
  const lines = content.split(/\r?\n/);
  const entries: M3uChannelEntry[] = [];
  let headerEpgUrl: string | null = null;
  let pending: {
    name: string;
    channelNumber?: number | null;
    groupTitle?: string;
    logoUrl?: string;
    tvgId?: string;
    tvgName?: string;
    radioAttr?: string;
    catchupMode?: string | null;
    catchupDays?: number | null;
    catchupSource?: string | null;
  } | null = null;
  let currentExtGrp: string | undefined;

  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) continue;

    if (trimmed.toUpperCase().startsWith("#EXTM3U")) {
      const rawTvg =
        readAttribute(trimmed, "url-tvg") ??
        readAttribute(trimmed, "x-tvg-url");
      if (rawTvg) {
        const firstUrl = rawTvg
          .split(",")
          .map((s) => s.trim())
          .find((s) => /^https?:\/\//i.test(s));
        if (firstUrl) headerEpgUrl = firstUrl;
      }
      continue;
    }

    if (trimmed.toUpperCase().startsWith("#EXTGRP:")) {
      const grp = trimmed.slice("#EXTGRP:".length).trim();
      if (grp) {
        currentExtGrp = grp;
        if (pending && !pending.groupTitle) {
          pending.groupTitle = grp;
        }
      }
      continue;
    }

    if (trimmed.toUpperCase().startsWith("#EXTINF:")) {
      // Extract channel display name after the last comma outside quotes
      let lastCommaIdx = -1;
      let inQuotes = false;
      for (let i = 0; i < trimmed.length; i++) {
        const ch = trimmed[i];
        if (ch === '"') inQuotes = !inQuotes;
        else if (ch === "," && !inQuotes) lastCommaIdx = i;
      }
      const rawName =
        lastCommaIdx >= 0 ? trimmed.slice(lastCommaIdx + 1).trim() : "";
      const chnoRaw =
        readAttribute(trimmed, "tvg-chno") ??
        readAttribute(trimmed, "channel-number");
      const parsedChno = chnoRaw ? Number.parseInt(chnoRaw, 10) : Number.NaN;
      const catchupDaysRaw = readAttribute(trimmed, "catchup-days");
      const parsedCatchupDays = catchupDaysRaw
        ? Number.parseInt(catchupDaysRaw, 10)
        : Number.NaN;

      pending = {
        name: rawName || readAttribute(trimmed, "tvg-name") || "Unknown",
        channelNumber:
          Number.isFinite(parsedChno) && parsedChno > 0 ? parsedChno : null,
        tvgId: readAttribute(trimmed, "tvg-id"),
        tvgName: readAttribute(trimmed, "tvg-name"),
        logoUrl: readAttribute(trimmed, "tvg-logo"),
        groupTitle: readAttribute(trimmed, "group-title") ?? currentExtGrp,
        radioAttr: readAttribute(trimmed, "radio"),
        catchupMode:
          readAttribute(trimmed, "catchup") ??
          readAttribute(trimmed, "catchup-type") ??
          null,
        catchupDays:
          Number.isFinite(parsedCatchupDays) && parsedCatchupDays > 0
            ? parsedCatchupDays
            : null,
        catchupSource: readAttribute(trimmed, "catchup-source") ?? null,
      };
      currentExtGrp = undefined;
      continue;
    }

    if (trimmed.startsWith("#")) continue;

    if (pending) {
      if (/^https?:\/\//i.test(trimmed)) {
        const { mediaKind, streamFormat } = classifyLiveStream({
          streamUrl: trimmed,
          radioAttr: pending.radioAttr,
          groupTitle: pending.groupTitle,
        });
        entries.push({
          name: pending.name || "Unknown",
          channelNumber: pending.channelNumber ?? null,
          groupTitle: pending.groupTitle,
          logoUrl: pending.logoUrl,
          streamUrl: trimmed,
          tvgId: pending.tvgId,
          tvgName: pending.tvgName,
          mediaKind,
          streamFormat,
          catchupMode: pending.catchupMode ?? null,
          catchupDays: pending.catchupDays ?? null,
          catchupSource: pending.catchupSource ?? null,
        });
      }
      pending = null;
    }
  }

  return { headerEpgUrl, entries };
}

export function parseM3u(content: string): M3uChannelEntry[] {
  return parseM3uDocument(content).entries;
}
