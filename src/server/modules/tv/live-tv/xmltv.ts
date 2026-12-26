import { DOMParser } from "@xmldom/xmldom";

export interface ParsedXmltvProgram {
  tvgId: string;
  title: string;
  description: string | null;
  category: string | null;
  episodeNum: string | null;
  iconUrl: string | null;
  startsAt: Date;
  endsAt: Date;
}

export interface ParsedXmltvChannelMeta {
  id: string;
  displayNames: string[];
  iconUrl: string | null;
}

export function parseXmltvTimestamp(value: string | null): Date | null {
  const match = value
    ?.trim()
    .match(
      /^(\d{4})(\d\d)(\d\d)(\d\d)(\d\d)(\d\d)?(?:\s*(?:([+-])(\d\d):?(\d\d)|UTC|GMT|Z))?$/i,
    );
  if (!match) return null;
  const [
    ,
    year,
    month,
    day,
    hour,
    minute,
    second = "00",
    sign = "+",
    hours = "00",
    minutes = "00",
  ] = match;
  const iso = `${year}-${month}-${day}T${hour}:${minute}:${second}`;
  const date = new Date(`${iso}Z`);
  if (
    !Number.isFinite(date.getTime()) ||
    date.toISOString().slice(0, 19) !== iso ||
    +hours > 23 ||
    +minutes > 59
  ) {
    return null;
  }
  return new Date(`${iso}${sign}${hours}:${minutes}`);
}

function formatXmltvNsEpisode(raw: string): string | null {
  // xmltv_ns is 0-indexed: "season . episode . part"
  const parts = raw.split(".").map((p) => p.trim());
  const seasonPart = parts[0] ? Number.parseInt(parts[0], 10) : Number.NaN;
  const epPart = parts[1] ? Number.parseInt(parts[1], 10) : Number.NaN;
  if (Number.isFinite(seasonPart) && Number.isFinite(epPart)) {
    return `S${String(seasonPart + 1).padStart(2, "0")}E${String(epPart + 1).padStart(2, "0")}`;
  }
  if (Number.isFinite(epPart)) {
    return `E${String(epPart + 1).padStart(2, "0")}`;
  }
  return raw.trim() || null;
}

function sanitizeXmltvInput(xml: string) {
  // Accept conventional XMLTV DOCTYPE declarations without resolving any external DTD or entities.
  const input = xml.replace(
    /<!DOCTYPE\s+tv(?:\s+(?:SYSTEM|PUBLIC)\s+[^>]+)?\s*>/i,
    "",
  );
  if (/<!DOCTYPE|<!ENTITY/i.test(input)) {
    throw new Error("Unsupported TV guide declaration");
  }
  const doc = new DOMParser({
    onError(level) {
      if (level === "fatalError") {
        throw new Error("Invalid TV guide XML");
      }
    },
  }).parseFromString(input, "application/xml");
  if (doc.documentElement?.tagName !== "tv") {
    throw new Error("Expected XMLTV guide");
  }
  return doc;
}

export function parseGuideDocument(xml: string): {
  channels: Map<string, ParsedXmltvChannelMeta>;
  programs: ParsedXmltvProgram[];
} {
  const doc = sanitizeXmltvInput(xml);
  const root = doc.documentElement!;

  const channels = new Map<string, ParsedXmltvChannelMeta>();
  const channelNodes = root.getElementsByTagName("channel");
  const maxChannels = Math.min(channelNodes.length, 25_000);
  for (let i = 0; i < maxChannels; i++) {
    const node = channelNodes.item(i)!;
    const id = node.getAttribute("id")?.trim();
    if (!id) continue;
    const displayNames: string[] = [];
    const nameNodes = node.getElementsByTagName("display-name");
    for (let j = 0; j < nameNodes.length; j++) {
      const text = nameNodes.item(j)?.textContent?.trim();
      if (text) displayNames.push(text);
    }
    const iconRaw =
      node.getElementsByTagName("icon").item(0)?.getAttribute("src")?.trim() ||
      null;
    channels.set(id, { id, displayNames, iconUrl: iconRaw });
  }

  const rows = root.getElementsByTagName("programme");
  if (rows.length > 50_000) {
    throw new Error("Too many TV guide entries");
  }

  const programs: ParsedXmltvProgram[] = [];
  for (let i = 0; i < rows.length; i++) {
    const row = rows.item(i)!;
    const tvgId = row.getAttribute("channel")?.trim();
    const startsAt = parseXmltvTimestamp(row.getAttribute("start"));
    const endsAt = parseXmltvTimestamp(row.getAttribute("stop"));
    const title = row
      .getElementsByTagName("title")
      .item(0)
      ?.textContent?.trim();
    if (!tvgId || !title || !startsAt || !endsAt || endsAt <= startsAt) {
      continue;
    }
    const description =
      row.getElementsByTagName("desc").item(0)?.textContent?.trim() || null;
    const category =
      row.getElementsByTagName("category").item(0)?.textContent?.trim() || null;

    let episodeNum: string | null = null;
    const epNodes = row.getElementsByTagName("episode-num");
    for (let j = 0; j < epNodes.length; j++) {
      const epNode = epNodes.item(j)!;
      const sys = epNode.getAttribute("system")?.trim().toLowerCase();
      const val = epNode.textContent?.trim();
      if (!val) continue;
      if (sys === "onscreen") {
        episodeNum = val;
        break;
      }
      if (sys === "xmltv_ns" && !episodeNum) {
        episodeNum = formatXmltvNsEpisode(val);
      } else if (!episodeNum) {
        episodeNum = val;
      }
    }

    const iconUrl =
      row.getElementsByTagName("icon").item(0)?.getAttribute("src")?.trim() ||
      null;

    programs.push({
      tvgId,
      title,
      description,
      category,
      episodeNum,
      iconUrl,
      startsAt,
      endsAt,
    });
  }

  return { channels, programs };
}

export function parseGuide(xml: string): ParsedXmltvProgram[] {
  return parseGuideDocument(xml).programs;
}
