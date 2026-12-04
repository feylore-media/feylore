import fs from "node:fs/promises";
import path from "node:path";
import { createHash } from "node:crypto";
import {
  formatCandidate,
  eligibleFormat,
  type FormatModule,
} from "../../../shared/media-formats.js";
import {
  ingestionGroupDefinition,
  type GroupDefinition,
} from "../../../shared/ingestion-groups.js";
import { StorageAdapter } from "../storage/adapter.js";
import { normalizeRelativePath } from "../../security/paths.js";
import type { CapabilityRegistry } from "./capability-registry.js";
import { inspectAudio } from "./processors/audio-input.js";

export interface GroupPlan {
  definition: GroupDefinition;
  scope: string;
  memberName: string;
}
export type AutomaticDiscovery = GroupPlan | { review: string } | undefined;
type Metadata = Record<string, unknown>;
type Member = GroupDefinition["members"][number];
interface Input {
  adapter: StorageAdapter;
  module: FormatModule;
  relativePath: string;
  boundary?: string;
  candidates?: { source: string; name: string }[];
  allowed(relativePath: string): Promise<boolean>;
  probe(relativePath: string, identityFilename: string): Promise<Metadata>;
}
interface Node {
  name: string;
  source: string;
  role: "media" | Member["role"];
  stem: string;
  logical: string;
  part?: number;
  disc?: number;
  track?: number;
  metadata: Metadata;
  observation: string;
}
interface Unit {
  key: string;
  title: string;
  artists: string[];
  strategy: string;
  nodes: Node[];
  video?: GroupDefinition["video"];
  podcast?: GroupDefinition["podcast"];
  ttrpg?: GroupDefinition["ttrpg"];
  review?: string;
}
const normal = (s: string) =>
  s
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[\s._-]+/g, " ")
    .trim();
const text = (v: unknown) =>
  typeof v === "string" && v.trim() && v.length <= 500 ? v.trim() : undefined;
const number = (v: unknown) =>
  typeof v === "number" && Number.isInteger(v) && v > 0 && v <= 99999
    ? v
    : undefined;
const discFolder = /^(?:cd|disc|disk)[ ._-]*(\d{1,3})$/i;
const assetFolder = /(?:\.assets$|^(?:assets|maps|artwork|covers|extras)$)/i;
const stem = (name: string) =>
  path.posix.basename(name, path.posix.extname(name));
const part = (name: string) => {
  const base = stem(name),
    m = /^(.*?)[ ._-]+(?:cd|disc|disk|part|pt)[ ._-]*(\d{1,3})$/i.exec(base);
  return { base: m?.[1]?.trim() || base, part: m ? Number(m[2]) : undefined };
};
const artists = (m: Metadata) => {
  const a = text(m.albumArtist);
  const known = (v: unknown): v is string =>
    !!text(v) && !/^unknown(?: artist| author)?$/i.test(String(v).trim());
  return a && known(a)
    ? [a]
    : Array.isArray(m.authors)
      ? m.authors.filter(known).slice(0, 32)
      : [];
};
const id = (value: unknown) =>
  createHash("sha256").update(JSON.stringify(value)).digest("hex");
const sourceKey = (node: Node) =>
  "source:" + normal(node.name) + ":" + node.observation;
const albumTitle = (m: Metadata) => {
  const value = text(m.album);
  return value && !/^(unknown(?: album)?|untitled)$/i.test(value)
    ? value
    : undefined;
};

/** Bounded source discovery only. Returned plans are persisted by the existing
 * group service; this module never creates media, owns files or dispatches jobs. */
export async function discoverAutomaticGroup(
  input: Input,
): Promise<AutomaticDiscovery> {
  const { adapter, module } = input;
  const relative = normalizeRelativePath(input.relativePath);
  const boundary = input.boundary ?? "";
  // A declaration owns its scope even when this particular input is unlisted.
  let ancestor = path.posix.dirname(relative);
  for (let depth = 0; depth < 32; depth++) {
    if (
      await adapter.exists(
        path.posix.join(
          ancestor === "." ? "" : ancestor,
          "feylore-ingest.json",
        ),
      )
    )
      return;
    if (ancestor === "." || ancestor === boundary) break;
    ancestor = path.posix.dirname(ancestor);
  }
  let scope = path.posix.dirname(relative);
  for (
    let depth = 0;
    depth < 3 &&
    scope !== boundary &&
    (discFolder.test(path.posix.basename(scope)) ||
      assetFolder.test(path.posix.basename(scope)));
    depth++
  )
    scope = path.posix.dirname(scope);
  const root = scope === "." ? "" : scope;
  const paths: string[] = [];
  let entries = 0,
    truncated = false;
  const walk = async (dir: string, depth: number): Promise<void> => {
    if (truncated || depth > 3) return;
    const handle = await fs.opendir(await adapter.resolve(dir));
    for await (const entry of handle) {
      if (++entries > 256) {
        truncated = true;
        break;
      }
      if (entry.name.startsWith(".")) continue;
      if (!entry.isFile() && !entry.isDirectory()) continue;
      const rel = path.posix.join(dir, entry.name);
      if (!(await input.allowed(rel))) continue;
      if (
        entry.isDirectory() &&
        (discFolder.test(entry.name) ||
          (["books", "comics", "ttrpg"].includes(module) &&
            assetFolder.test(entry.name)))
      )
        await walk(rel, depth + 1);
      else if (
        entry.isFile() &&
        formatCandidate(entry.name)?.role !== "transport" &&
        formatCandidate(entry.name)
      ) {
        paths.push(rel);
        if (paths.length > 128) {
          truncated = true;
          break;
        }
      }
      if (truncated) break;
    }
  };
  if (input.candidates) {
    truncated = input.candidates.length > 128;
    for (const candidate of input.candidates.slice(0, 128))
      if (await input.allowed(candidate.source)) paths.push(candidate.source);
  } else await walk(root, 0);
  const displayNames = new Map(
    input.candidates?.map((c) => [c.source, c.name]),
  );
  if (!(await input.allowed(relative)))
    return { review: "source_authority_conflict" };
  if (truncated) {
    const f = formatCandidate(displayNames.get(relative) ?? relative);
    if (
      f?.role !== "media" ||
      module === "audiobooks" ||
      part(displayNames.get(relative) ?? relative).part
    )
      return { review: "discovery_limit" };
    paths.splice(0, paths.length, relative);
  } else if (!paths.includes(relative)) paths.push(relative);
  const nodes: Node[] = [];
  for (const source of paths.sort()) {
    const candidate = formatCandidate(displayNames.get(source) ?? source);
    if (!candidate || candidate.role === "transport") continue;
    if (
      candidate.role === "media" &&
      !eligibleFormat(displayNames.get(source) ?? source, module)
    )
      continue;
    const name = displayNames.get(source) ?? path.posix.relative(root, source),
      parsed = part(name),
      extension = path.posix.extname(name);
    const before = await adapter.stat(source);
    let metadata: Metadata = {};
    if (
      candidate.role === "media" &&
      ["audiobooks", "music", "podcasts", "movies", "tv"].includes(module)
    ) {
      try {
        metadata = await input.probe(source, parsed.base + extension);
      } catch {
        // Classification/validation remains the worker's responsibility.
        if (source === relative) return;
        continue;
      }
    }
    const after = await adapter.stat(source);
    if (
      before.size !== after.size ||
      before.mtimeMs !== after.mtimeMs ||
      before.ctimeMs !== after.ctimeMs ||
      before.ino !== after.ino
    ) {
      if (source === relative) return { review: "changing_group_input" };
      continue;
    }
    const folder = name
      .split("/")
      .slice(0, -1)
      .map((p) => discFolder.exec(p))
      .find(Boolean);
    const filenameTrack =
      /^(\d{1,3})(?:[ ._-]+|$)/.exec(stem(name)) ??
      / - (?:track |chapter )?(\d{1,3}) - /i.exec(stem(name));
    nodes.push({
      name,
      source,
      role: candidate.role,
      stem: normal(stem(name)),
      logical: normal(parsed.base),
      part: parsed.part,
      disc:
        number(metadata.discNumber) ?? (folder ? Number(folder[1]) : undefined),
      track:
        number(metadata.trackNumber) ??
        (filenameTrack ? Number(filenameTrack[1]) : undefined),
      metadata,
      observation: id([
        String(after.dev),
        String(after.ino),
        after.birthtimeMs,
        after.size,
        after.mtimeMs,
        after.ctimeMs,
      ]),
    });
  }
  const current = nodes.find((n) => n.source === relative);
  if (!current) return;
  // Associated TTRPG PDFs are assets only when their names bind to a different
  // publication. A file called Map.pdf alone remains a primary publication.
  if (module === "ttrpg")
    for (const n of nodes.filter((n) => n.role === "media"))
      if (
        /^.+? - (?:map|handout|artwork|character sheet)\b/i.test(
          stem(n.name),
        ) ||
        n.name
          .split("/")
          .slice(0, -1)
          .some((d) => /\.assets$/i.test(d)) ||
        nodes.some(
          (p) =>
            p !== n &&
            p.role === "media" &&
            n.stem.startsWith(p.stem + " ") &&
            /\b(?:map|handout|artwork|character sheet)\b/i.test(
              n.stem.slice(p.stem.length),
            ),
        )
      )
        n.role = "asset";
  if (module === "ttrpg")
    for (const n of nodes.filter((n) => n.role === "artwork"))
      if (
        !/\b(?:cover|poster|folder)$/.test(n.stem) &&
        nodes.some(
          (p) =>
            p.role === "media" &&
            n.stem !== p.stem &&
            (n.stem.startsWith(p.stem + " ") ||
              n.name
                .split("/")
                .slice(0, -1)
                .some((d) => normal(d.replace(/\.assets$/i, "")) === p.stem)),
        )
      )
        n.role = "asset";
  const media = nodes.filter((n) => n.role === "media"),
    units = new Map<string, Unit>();
  for (const n of media) {
    const m = n.metadata,
      a = artists(m),
      title = text(m.title) ?? stem(n.name),
      album = albumTitle(m);
    let u: Unit = {
      key: sourceKey(n),
      title,
      artists: a,
      strategy: "publication.companions",
      nodes: [],
    };
    if (module === "audiobooks" || module === "music") {
      const commonTitle =
        module === "audiobooks" &&
        m.titleProvenance === "embedded.audio.tags" &&
        !/^(?:unknown(?: title| book)?|untitled)$/i.test(title) &&
        !/^(?:chapter|track|part)\s*\d/i.test(title)
          ? title
          : undefined;
      const collective = album ?? commonTitle;
      if (collective && a.length) {
        u = {
          ...u,
          key:
            "album:" +
            id([
              normal(collective),
              a.map(normal).sort(),
              m.musicbrainzReleaseId ?? m.asin ?? "",
              module === "music" ? (m.releaseDate ?? "") : "",
            ]),
          title: collective,
          strategy: module + ".embedded-album",
        };
      } else if (
        module === "audiobooks" &&
        ((n.track && media.filter((p) => p.track).length > 1) ||
          (album &&
            media.filter((p) => albumTitle(p.metadata) === album).length > 1))
      )
        u.review = "audiobook_identity_ambiguous";
    } else if (module === "movies" || module === "tv") {
      if (
        module === "tv" &&
        (!text(m.showTitle) || !Array.isArray(m.episodeNumbers))
      )
        u.review = "episode_identity_ambiguous";
      u = {
        ...u,
        title,
        strategy: module + ".numbered-publication",
        video: {
          ...(text(m.releaseDate)
            ? { releaseDate: String(m.releaseDate) }
            : {}),
          ...(module === "tv"
            ? {
                showTitle: String(m.showTitle),
                seasonNumber: Number(m.seasonNumber),
                episodeNumbers: m.episodeNumbers as number[],
              }
            : {}),
        },
      };
      if (n.part)
        u.key =
          "multipart:" +
          id([
            n.logical,
            module === "tv" ? m.showTitle : title,
            m.seasonNumber ?? null,
            m.episodeNumbers ?? null,
            m.releaseDate ?? null,
          ]);
      if (
        n.part &&
        new Set(
          media
            .filter((p) => p.part && p.logical === n.logical)
            .map((p) => normal(text(p.metadata.title) ?? p.logical)),
        ).size > 1
      )
        u.review = "multipart_identity_ambiguous";
    } else if (module === "podcasts") {
      if (!text(m.showTitle)) u.review = "podcast_show_ambiguous";
      u = {
        ...u,
        strategy: "podcasts.episode",
        podcast: {
          showTitle: text(m.showTitle) ?? title,
          ...(typeof m.episodeNumber === "number" &&
          Number.isInteger(m.episodeNumber) &&
          m.episodeNumber >= 0
            ? { episodeNumber: m.episodeNumber }
            : {}),
          ...(typeof m.seasonNumber === "number"
            ? { seasonNumber: m.seasonNumber }
            : {}),
          ...(text(m.publishedAt)
            ? { publishedAt: String(m.publishedAt) }
            : {}),
        },
      };
    } else if (module === "ttrpg") {
      u.ttrpg = {
        resourceType: /\b(?:core|rulebook)\b/i.test(n.stem)
          ? "core-rulebook"
          : /\badventure\b/i.test(n.stem)
            ? "adventure"
            : /\bsupplement\b/i.test(n.stem)
              ? "supplement"
              : "publication",
        tags: [],
      };
    }
    const old = units.get(u.key);
    if (old) old.nodes.push(n);
    else units.set(u.key, { ...u, nodes: [n] });
  }
  const list = [...units.values()];
  for (const u of list) {
    u.nodes.sort(
      (a, b) =>
        (a.disc ?? 1) - (b.disc ?? 1) ||
        (a.part ?? a.track ?? 0) - (b.part ?? b.track ?? 0) ||
        a.name.localeCompare(b.name),
    );
    const ordinals = new Set<string>();
    for (const n of u.nodes) {
      const ordinal = n.part ?? n.track;
      if (u.nodes.length > 1 && (module === "audiobooks" || n.part)) {
        const k = `${n.disc ?? 1}:${ordinal}`;
        if (!ordinal || ordinals.has(k)) u.review = "member_order_ambiguous";
        ordinals.add(k);
      }
    }
  }
  const bindings = new Map<Node, { unit: Unit; role: Member["role"] }>();
  for (const n of nodes.filter((n) => n.role !== "media")) {
    let s = n.stem;
    for (let i = 0; i < 4; i++)
      s = s.replace(
        / (?:[a-z]{2,3}|forced|sdh|cc|cover|poster|metadata|chapters)$/i,
        "",
      );
    const matches = list.filter(
      (u) =>
        normal(u.title) === s ||
        u.nodes.some(
          (p) =>
            p.stem === n.stem ||
            p.stem === s ||
            p.logical === s ||
            (["books", "comics", "ttrpg"].includes(module) &&
              (n.stem.startsWith(p.stem + " ") ||
                n.name
                  .split("/")
                  .slice(0, -1)
                  .some(
                    (d) => normal(d.replace(/\.assets$/i, "")) === p.stem,
                  ))),
        ),
    );
    const exact = list.filter((u) =>
      u.nodes.some((p) => normal(path.posix.basename(p.name)) === s),
    );
    let matched = exact.length ? exact : matches;
    if (
      !matched.length &&
      /^(?:cover|folder|poster|metadata|chapters|album|show|podcast)$/.test(
        n.stem,
      ) &&
      list.length === 1
    )
      matched = list;
    if (
      !matched.length &&
      module === "podcasts" &&
      n.role === "artwork" &&
      /^(cover|folder|show|podcast)$/.test(n.stem) &&
      list.length &&
      new Set(list.map((u) => normal(u.podcast?.showTitle ?? ""))).size === 1
    ) {
      const selected = [...list].sort(
        (a, b) =>
          (a.podcast?.episodeNumber ?? 0) - (b.podcast?.episodeNumber ?? 0) ||
          a.key.localeCompare(b.key),
      )[0]!;
      bindings.set(n, { unit: selected, role: "show-artwork" });
      continue;
    }
    if (matched.length === 1)
      bindings.set(n, { unit: matched[0]!, role: n.role as Member["role"] });
  }
  const target =
    current.role === "media"
      ? list.find((u) => u.nodes.includes(current))
      : bindings.get(current)?.unit;
  if (!target) return { review: "unmatched_or_ambiguous_companion" };
  if (target.review) return { review: target.review };
  const content: Member[] = target.nodes.map((n) => ({
    name: n.name,
    role: "content",
    required:
      module === "music"
        ? n === (current.role === "media" ? current : target.nodes[0])
        : true,
    ...(n.disc ? { disc: n.disc } : {}),
    ...((n.part ?? n.track) ? { track: n.part ?? n.track } : {}),
  }));
  const companions: Member[] = [...bindings]
    .filter(([, b]) => b.unit === target)
    .map(([n, b]) => ({ name: n.name, role: b.role, required: false }));
  const definition = ingestionGroupDefinition.parse({
    key: "auto-v1:" + id(target.key),
    module,
    title: target.title,
    publication: ["music", "podcasts"].includes(module)
      ? "incremental"
      : "coordinated",
    artists: target.artists,
    inference: {
      version: 1,
      strategy: target.strategy,
      evidence: [
        "authorized_intake_context",
        target.strategy,
        ...(truncated ? ["bounded_partial_window"] : []),
      ],
    },
    ...(target.video ? { video: target.video } : {}),
    ...(target.podcast ? { podcast: target.podcast } : {}),
    ...(target.ttrpg ? { ttrpg: target.ttrpg } : {}),
    members: [...content, ...companions],
  });
  return { definition, scope: root || ".", memberName: current.name };
}

export async function probeGroupingMetadata(
  capabilities: CapabilityRegistry,
  adapter: StorageAdapter,
  relative: string,
  filename: string,
  module: FormatModule,
): Promise<Record<string, unknown>> {
  if (!["audiobooks", "music", "podcasts", "movies", "tv"].includes(module))
    return {};
  const file = await adapter.resolve(relative),
    signal = AbortSignal.timeout(10000);
  const video = module === "movies" || module === "tv";
  if (!video)
    await inspectAudio(
      file,
      filename,
      module as "audiobooks" | "music" | "podcasts",
    );
  const result = await capabilities.execute(
    {
      module,
      format: video ? "video" : "audio",
      operation: video ? "video-metadata" : "audio-metadata",
      before: [],
      primary: video
        ? "feylore.video.local"
        : module === "music"
          ? "feylore.music.tags"
          : module === "podcasts"
            ? "feylore.podcast.tags"
            : "feylore.audio.tags",
      after: [],
    },
    { file, filename, ...(video ? { module } : {}) },
    signal,
  );
  const metadata = result.at(-1)!.value as Record<string, unknown>;
  return Object.fromEntries(
    [
      "title",
      "titleProvenance",
      "album",
      "albumArtist",
      "authors",
      "discNumber",
      "trackNumber",
      "musicbrainzReleaseId",
      "asin",
      "releaseDate",
      "showTitle",
      "episodeNumber",
      "seasonNumber",
      "episodeNumbers",
      "publishedAt",
    ]
      .filter((k) => metadata[k] !== undefined)
      .map((k) => [k, metadata[k]]),
  );
}
