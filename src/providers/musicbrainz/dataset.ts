import type { ProviderDataset } from "../../shared/metadata-datasets.js";
import { releaseToPayload, recordingToPayload } from "./canonical-map.js";

export const musicbrainzDatasets: ProviderDataset[] = (
  ["release", "recording"] as const
).map((kind) => ({
  id: kind,
  name: `MusicBrainz ${kind} JSON`,
  license: "CC0-1.0 (core lookup fields only)",
  documentation: "https://metabrainz.org/datasets",
  format: "musicbrainz-jsonl",
  containers: ["plain", "tar.xz"],
  archiveEntry: `mbdump/${kind}`,
  async check(http) {
    const root = "https://data.metabrainz.org/pub/musicbrainz/data/json-dumps/";
    const version = (await http.text(`${root}LATEST`)).trim();
    if (!/^\d{8}-\d{6}$/.test(version))
      throw new SyntaxError("Invalid MusicBrainz version manifest");
    const sums = await http.text(`${root}${version}/SHA256SUMS`);
    const checksum = sums
      .split(/\r?\n/)
      .map((line) => line.match(/^([a-fA-F0-9]{64})\s+\*?(.+)$/))
      .find((match) => match?.[2] === `${kind}.tar.xz`)?.[1];
    if (!checksum)
      throw new Error("MusicBrainz SHA256SUMS is missing selected dataset");
    return {
      version,
      url: `${root}${version}/${kind}.tar.xz`,
      mirrorPath: `${version}/${kind}.tar.xz`,
      sha256: checksum.toLowerCase(),
    };
  },
  parse(line) {
    const raw = JSON.parse(line);
    if (
      !raw ||
      typeof raw.id !== "string" ||
      !/^[a-f0-9-]{36}$/i.test(raw.id) ||
      typeof raw.title !== "string"
    )
      throw new SyntaxError("Invalid MusicBrainz JSON entity");
    // Never retain supplementary ratings, tags, annotations or complete upstream documents.
    const core = {
      id: raw.id,
      title: raw.title,
      date: raw.date,
      length: raw.length,
      "artist-credit": raw["artist-credit"],
      releases: raw.releases?.map(
        (r: { id?: string; title?: string; date?: string }) => ({
          id: r.id,
          title: r.title,
          date: r.date,
        }),
      ),
    };
    const payload =
      kind === "release" ? releaseToPayload(core) : recordingToPayload(core);
    return {
      id: raw.id,
      kind,
      keys: [`${kind}:${raw.id.toLowerCase()}`],
      document: JSON.parse(JSON.stringify(payload)),
    };
  },
  async lookup(context, reader) {
    const hints = context.hints ?? {};
    const id =
      hints[
        kind === "release" ? "musicbrainzReleaseId" : "musicbrainzRecordingId"
      ] ?? hints[`${kind}Id`];
    if (typeof id !== "string") return null;
    const record = (await reader.find(`${kind}:${id.toLowerCase()}`, 1))[0];
    return record ? { externalId: record.id, payload: record.document } : null;
  },
}));
