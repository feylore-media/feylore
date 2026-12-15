import { DOMParser } from "@xmldom/xmldom";

function xmlTime(value: string | null) {
  const match = value
    ?.trim()
    .match(
      /^(\d{4})(\d\d)(\d\d)(\d\d)(\d\d)(\d\d)?(?:\s*([+-])(\d\d)(\d\d))?$/,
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
  const date = new Date(iso + "Z");
  if (
    !Number.isFinite(date.getTime()) ||
    date.toISOString().slice(0, 19) !== iso ||
    +hours > 23 ||
    +minutes > 59
  )
    return null;
  return new Date(iso + sign + hours + ":" + minutes);
}

export function parseGuide(xml: string) {
  // Accept the conventional XMLTV declaration without resolving external DTDs.
  const input = xml.replace(
    /<!DOCTYPE\s+tv\s+SYSTEM\s+["']xmltv\.dtd["']\s*>/i,
    "",
  );
  if (/<!DOCTYPE|<!ENTITY/i.test(input))
    throw new Error("Unsupported TV guide declaration");
  const root = new DOMParser({
    onError() {
      throw new Error("Invalid TV guide XML");
    },
  }).parseFromString(input, "application/xml").documentElement;
  if (root?.tagName !== "tv") throw new Error("Expected XMLTV guide");
  const rows = root.getElementsByTagName("programme");
  if (rows.length > 50000) throw new Error("Too many TV guide entries");
  const programs = [];
  for (let i = 0; i < rows.length; i++) {
    const row = rows.item(i)!;
    const tvgId = row.getAttribute("channel")?.trim();
    const startsAt = xmlTime(row.getAttribute("start"));
    const endsAt = xmlTime(row.getAttribute("stop"));
    const title = row
      .getElementsByTagName("title")
      .item(0)
      ?.textContent?.trim();
    if (!tvgId || !title || !startsAt || !endsAt || endsAt <= startsAt)
      continue;
    const description =
      row.getElementsByTagName("desc").item(0)?.textContent?.trim() || null;
    programs.push({ tvgId, title, description, startsAt, endsAt });
  }
  return programs;
}
