import { existsSync } from "node:fs";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { createHash, randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { DOMParser } from "@xmldom/xmldom";
import { z } from "zod";
import type { Database } from "../../db/client.js";
import type { AppConfig } from "../../config.js";
import type { FileService } from "../files/service.js";
import {
  ctcPolicySchema,
  type CtcPolicy,
} from "../../../shared/storyteller-ctc.js";
import { NotFoundError, ValidationError } from "../../../shared/errors.js";
import { runBoundedProcessor } from "../jobs/processor-process.js";
import {
  hashArchiveEntry,
  inspectArchive,
  readArchiveEntry,
} from "../media-extraction/archive.js";
import { hashFileOnce, placeManagedFile } from "../intake/storage-placement.js";
import { upsertFileRow } from "../intake/identity-utils.js";

const probe = promisify(execFile);
const workerUrl = new URL("file:///opt/storyteller/align.mjs");
const emitterUrl = new URL("./emit.mjs", workerUrl);
const isStorytellerInstalled = () =>
  process.platform === "linux" && existsSync(fileURLToPath(emitterUrl));
const limits = {
  timeoutMs: 3600000,
  maxBytes: 4 * 1024 ** 3,
  memoryMiB: 2048,
};

async function remoteSettings() {
  const serverUrl = process.env.FEYLORE_CTC_SERVER_URL;
  const file = process.env.FEYLORE_CTC_API_KEY_FILE;
  if (!serverUrl || !file) throw new Error("ctc_server_unconfigured");
  return {
    serverUrl,
    apiKey: (await fs.readFile(file, "utf8")).trim(),
    allowAudioUpload: process.env.FEYLORE_CTC_ALLOW_AUDIO_UPLOAD === "true",
  };
}

export function ctcInstallationStatus() {
  let serverUrl: string | undefined;
  try {
    serverUrl = new URL(process.env.FEYLORE_CTC_SERVER_URL ?? "").origin;
  } catch {
    // Unconfigured
  }
  return {
    installed: isStorytellerInstalled(),
    serverUrl,
    credentialConfigured: Boolean(process.env.FEYLORE_CTC_API_KEY_FILE),
    uploadAuthorized: process.env.FEYLORE_CTC_ALLOW_AUDIO_UPLOAD === "true",
    localEnabled: process.env.FEYLORE_CTC_LOCAL === "true",
  };
}

export async function testCtcConnection(
  policy: CtcPolicy,
  signal = new AbortController().signal,
) {
  if (!isStorytellerInstalled()) return { outcome: "unavailable" as const };
  if (policy.mode === "local" && process.env.FEYLORE_CTC_LOCAL !== "true") {
    return { outcome: "unavailable" as const };
  }
  const directory = await fs.mkdtemp(
    path.join(os.tmpdir(), "feylore-ctc-probe-"),
  );
  try {
    return await runBoundedProcessor(
      emitterUrl,
      {
        ...(policy.mode === "local" ? {} : await remoteSettings()),
        mode: policy.mode === "local" ? "local" : "remote",
        device: policy.device,
        model: policy.model,
        language: policy.language,
        dtype: policy.precision,
        probe: true,
        timeoutMs: 10000,
      },
      directory,
      { ...limits, timeoutMs: 12000 },
      signal,
    );
  } catch {
    return { outcome: "unavailable" as const };
  } finally {
    await fs.rm(directory, { recursive: true, force: true }).catch(() => {});
  }
}

export async function verifyGeneratedClips(
  file: string,
  tracksDir: string,
  evidence: readonly { extension: string; audioSha256: string }[],
  config: AppConfig,
  signal: AbortSignal,
) {
  const entries = await inspectArchive(file, config, {
    publicationMembers: true,
    signal,
  });
  const durations = new Map<string, number>();
  const byHash = new Map<string, number>();
  for (const [index, track] of evidence.entries()) {
    const filename = String(index + 1).padStart(4, "0") + "." + track.extension;
    const { stdout } = await probe(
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
        path.join(tracksDir, filename),
      ],
      { timeout: 20000, maxBuffer: 8192, signal, windowsHide: true },
    );
    const duration = Number(stdout.trim());
    if (!Number.isFinite(duration) || duration <= 0) {
      throw new Error("invalid_audio_duration");
    }
    byHash.set(track.audioSha256, duration);
  }
  let clips = 0;
  for (const entry of entries.filter((e) =>
    e.name.toLowerCase().endsWith(".smil"),
  )) {
    const xml = await readArchiveEntry(file, entry, 8 * 1024 ** 2, signal);
    if (/<!DOCTYPE|<!ENTITY/i.test(xml)) throw new Error("invalid_overlay_xml");
    const doc = new DOMParser().parseFromString(xml, "application/xml");
    for (const par of Array.from(
      doc.getElementsByTagNameNS("http://www.w3.org/ns/SMIL", "par"),
    )) {
      const audio = par.getElementsByTagNameNS(
        "http://www.w3.org/ns/SMIL",
        "audio",
      )[0];
      const text = par.getElementsByTagNameNS(
        "http://www.w3.org/ns/SMIL",
        "text",
      )[0];
      if (!audio || !text?.getAttribute("src")?.includes("#")) {
        throw new Error("missing_overlay_reference");
      }
      const name = path.posix.join(
        path.posix.dirname(entry.name),
        decodeURIComponent(audio.getAttribute("src") ?? ""),
      );
      if (!durations.has(name)) {
        const media = entries.find((e) => e.name === name);
        if (!media) throw new Error("missing_overlay_audio");
        const hash = await hashArchiveEntry(file, media, signal);
        const duration = byHash.get(hash);
        if (!duration) throw new Error("embedded_audio_changed");
        durations.set(name, duration);
      }
      const times = ["clipBegin", "clipEnd"].map((attribute) => {
        const time = audio.getAttribute(attribute) ?? "";
        if (!/^\d+(?:\.\d+)?s$/.test(time)) {
          throw new Error("unexpected_generated_clock");
        }
        return Number(time.slice(0, -1));
      });
      if (times[1]! <= times[0]! || times[1]! > durations.get(name)! + 0.001) {
        throw new Error("overlay_clip_out_of_bounds");
      }
      clips++;
    }
  }
  if (!clips) throw new Error("missing_overlay_clips");
  return clips;
}

const alignmentOutputSchema = z.discriminatedUnion("outcome", [
  z.object({ outcome: z.literal("existing-overlays") }),
  z.object({ outcome: z.literal("generated"), output: z.string() }),
]);

/**
 * Independent Storyteller CTC Media Overlay alignment service operating directly
 * on registered Book and Audiobook Works/Representations.
 */
export class MediaAlignmentService {
  constructor(
    private readonly db: Database,
    private readonly config: AppConfig,
    private readonly files: FileService,
  ) {}

  getStatus() {
    return ctcInstallationStatus();
  }

  async alignBookWithAudiobook(input: {
    bookId: string;
    audiobookId: string;
    bookRepresentationId?: string;
    audiobookRepresentationId?: string;
    policy?: Partial<CtcPolicy>;
    signal?: AbortSignal;
  }): Promise<{
    outcome: "generated" | "existing-overlays";
    newRepresentationId?: string;
    fileId?: string;
    clips?: number;
  }> {
    if (!isStorytellerInstalled()) {
      throw new ValidationError(
        "Optional Storyteller CTC processor is not installed on this host",
      );
    }
    const signal = input.signal ?? new AbortController().signal;
    const policy = ctcPolicySchema.parse(input.policy ?? {});

    // Locate book EPUB representation
    const bookRep = (
      await this.db.$client.query<{
        rep_id: string;
        manifestation_id: string | null;
        storage_location_id: string;
        relative_path: string;
      }>(
        `SELECT r.id rep_id, r.manifestation_id, f.storage_location_id, f.relative_path
         FROM representations r
         JOIN creative_work_manifestations m ON m.id = r.manifestation_id
         JOIN creative_work_expressions e ON e.id = m.expression_id AND e.work_type = 'book' AND e.work_id = $1
         JOIN representation_files rf ON rf.representation_id = r.id
         JOIN files f ON f.id = rf.file_id
         WHERE r.format = 'epub' AND r.status = 'active'
           AND ($2::uuid IS NULL OR r.id = $2)
         ORDER BY r.created_at DESC
         LIMIT 1`,
        [input.bookId, input.bookRepresentationId ?? null],
      )
    ).rows[0];
    if (!bookRep) {
      throw new NotFoundError("Active EPUB representation not found for book");
    }

    // Locate audiobook audio files
    const audioFiles = (
      await this.db.$client.query<{
        storage_location_id: string;
        relative_path: string;
      }>(
        `SELECT f.storage_location_id, f.relative_path
         FROM representations r
         JOIN creative_work_manifestations m ON m.id = r.manifestation_id
         JOIN creative_work_expressions e ON e.id = m.expression_id AND e.work_type = 'audiobook' AND e.work_id = $1
         JOIN representation_files rf ON rf.representation_id = r.id AND rf.role IN ('content', 'primary')
         JOIN files f ON f.id = rf.file_id
         WHERE r.status = 'active'
           AND ($2::uuid IS NULL OR r.id = $2)
         ORDER BY rf.sort_order ASC`,
        [input.audiobookId, input.audiobookRepresentationId ?? null],
      )
    ).rows;
    if (!audioFiles.length) {
      throw new NotFoundError("Active audio files not found for audiobook");
    }

    const storage = this.files.getStorageService();
    const epubFull = await storage
      .get(bookRep.storage_location_id)
      .resolve(bookRep.relative_path);
    const workDir = await fs.mkdtemp(path.join(os.tmpdir(), "feylore-align-"));
    const tracksDir = path.join(workDir, "tracks");
    const emissionsDir = path.join(workDir, "emissions");
    await fs.mkdir(tracksDir, { recursive: true });
    await fs.mkdir(emissionsDir, { recursive: true });

    try {
      const evidence: Array<{
        extension: string;
        audioSha256: string;
        emissionsSha256: string;
      }> = [];

      for (const [idx, audio] of audioFiles.entries()) {
        const audioFull = await storage
          .get(audio.storage_location_id)
          .resolve(audio.relative_path);
        const ext = path.extname(audio.relative_path).slice(1).toLowerCase();
        const stagedName = `${String(idx + 1).padStart(4, "0")}.${ext}`;
        const stagedPath = path.join(tracksDir, stagedName);
        await fs.copyFile(audioFull, stagedPath);
        const hashed = await hashFileOnce(stagedPath, {
          hashEnabled: true,
          signal,
        });
        const emitRes = await runBoundedProcessor<{ output: string }>(
          emitterUrl,
          {
            ...(policy.mode === "local" ? {} : await remoteSettings()),
            mode: policy.mode === "local" ? "local" : "remote",
            device: policy.device,
            model: policy.model,
            language: policy.language,
            dtype: policy.precision,
            audio: stagedPath,
            output: path.join(
              emissionsDir,
              `${String(idx + 1).padStart(4, "0")}.json`,
            ),
          },
          workDir,
          limits,
          signal,
        );
        const emitHash = createHash("sha256")
          .update(await fs.readFile(emitRes.output))
          .digest("hex");
        evidence.push({
          extension: ext,
          audioSha256: hashed.checksum,
          emissionsSha256: emitHash,
        });
      }

      const aligned = alignmentOutputSchema.parse(
        await runBoundedProcessor(
          workerUrl,
          {
            source: epubFull,
            workspace: workDir,
            tracks: tracksDir,
            emissions: emissionsDir,
            evidence,
            language: policy.language,
            granularity: policy.granularity,
          },
          workDir,
          limits,
          signal,
        ),
      );

      if (aligned.outcome === "existing-overlays") {
        return { outcome: "existing-overlays" };
      }

      const clips = await verifyGeneratedClips(
        aligned.output,
        tracksDir,
        evidence,
        this.config,
        signal,
      );

      const managedId = await this.files.getManagedStorageLocationId();
      if (!managedId) {
        throw new NotFoundError("No managed storage location configured");
      }
      const hashedOut = await hashFileOnce(aligned.output, {
        hashEnabled: true,
        signal,
      });
      const placed = await placeManagedFile({
        sourceFullPath: aligned.output,
        sourceSize: hashedOut.size,
        sourceChecksum: hashedOut.checksum,
        destAdapter: storage.get(managedId),
        destStorageLocationId: managedId,
        targetRelativePath: path.posix.join(
          "aligned",
          input.bookId,
          `${Date.now().toString(36)}-aligned.epub`,
        ),
        signal,
      });

      const client = await this.db.$client.connect();
      try {
        await client.query("BEGIN");
        const fileId = await upsertFileRow(client, {
          storageLocationId: placed.storageLocationId,
          relativePath: placed.relativePath,
          size: placed.size,
          checksum: placed.checksum,
          mediaType: "application/epub+zip",
          mtimeMs: Date.now(),
        });
        const newRepresentationId = randomUUID();
        await client.query(
          `INSERT INTO representations(id, manifestation_id, format, domain_module, status)
           VALUES($1, $2, 'epub', 'books', 'active')`,
          [newRepresentationId, bookRep.manifestation_id],
        );
        await client.query(
          `INSERT INTO representation_files(representation_id, file_id, role, sort_order)
           VALUES($1, $2, 'primary', 0)`,
          [newRepresentationId, fileId],
        );
        await client.query("COMMIT");
        return {
          outcome: "generated",
          newRepresentationId,
          fileId,
          clips,
        };
      } catch (err) {
        await client.query("ROLLBACK").catch(() => {});
        throw err;
      } finally {
        client.release();
      }
    } finally {
      await fs.rm(workDir, { recursive: true, force: true }).catch(() => {});
    }
  }
}
