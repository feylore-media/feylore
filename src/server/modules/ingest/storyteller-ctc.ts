import { existsSync } from "node:fs";
import { readFile, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import {
  ctcPolicySchema,
  type CtcPolicy,
} from "../../../shared/storyteller-ctc.js";
import { fileURLToPath } from "node:url";
import { z } from "zod";
import type { CapabilityRegistry } from "./capability-registry.js";
import { runBoundedProcessor } from "../jobs/processor-process.js";
import { validatePublication } from "./publication-validation.js";

const worker = new URL("file:///opt/storyteller/align.mjs");
const emitter = new URL("./emit.mjs", worker);
const installed = () =>
  process.platform === "linux" && existsSync(fileURLToPath(emitter));
const limits = { timeoutMs: 3600000, maxBytes: 4 * 1024 ** 3, memoryMiB: 2048 };
async function remoteSettings() {
  const serverUrl = process.env.FEYLORE_CTC_SERVER_URL;
  const file = process.env.FEYLORE_CTC_API_KEY_FILE;
  if (!serverUrl || !file) throw new Error("ctc_server_unconfigured");
  return {
    serverUrl,
    apiKey: (await readFile(file, "utf8")).trim(),
    allowAudioUpload: process.env.FEYLORE_CTC_ALLOW_AUDIO_UPLOAD === "true",
  };
}

export async function testCtcConnection(
  policy: CtcPolicy,
  signal: AbortSignal,
) {
  if (!installed()) return { outcome: "unavailable" };
  if (policy.mode === "local" && process.env.FEYLORE_CTC_LOCAL !== "true")
    return { outcome: "unavailable" };
  const directory = await mkdtemp(path.join(tmpdir(), "feylore-ctc-probe-"));
  try {
    return await runBoundedProcessor(
      emitter,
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
    return { outcome: "unavailable" };
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}
const sha256 = z.string().regex(/^[a-f0-9]{64}$/);
export function ctcInstallationStatus() {
  let serverUrl: string | undefined;
  try {
    serverUrl = new URL(process.env.FEYLORE_CTC_SERVER_URL ?? "").origin;
  } catch {
    /* Unconfigured. */
  }
  return {
    installed: installed(),
    serverUrl,
    credentialConfigured: Boolean(process.env.FEYLORE_CTC_API_KEY_FILE),
    uploadAuthorized: process.env.FEYLORE_CTC_ALLOW_AUDIO_UPLOAD === "true",
    localEnabled: process.env.FEYLORE_CTC_LOCAL === "true",
  };
}
const input = z.object({
  maxBytes: z
    .number()
    .int()
    .min(1024 * 1024)
    .max(4 * 1024 ** 3)
    .default(4 * 1024 ** 3),
  source: z.string(),
  workspace: z.string(),
  tracks: z.string(),
  emissions: z.string(),
  evidence: z
    .array(
      z.object({
        extension: z.enum([
          "mp3",
          "m4a",
          "m4b",
          "aac",
          "ogg",
          "opus",
          "flac",
          "wav",
        ]),
        audioSha256: sha256,
        emissionsSha256: sha256,
      }),
    )
    .min(1)
    .max(9999),
});
export async function verifyCtcEvidence(
  staged: z.infer<typeof input>,
  signal: AbortSignal,
) {
  const result = await runBoundedProcessor(
    worker,
    { ...input.parse(staged), verifyOnly: true },
    staged.workspace,
    limits,
    signal,
  );
  z.object({ outcome: z.literal("verified") }).parse(result);
}
const configuration = z
  .object({
    language: z
      .string()
      .max(64)
      .refine((value) => {
        try {
          return Boolean(new Intl.Locale(value).language);
        } catch {
          return false;
        }
      }),
    granularity: z.enum(["sentence", "word"]),
  })
  .strict();
const output = z.discriminatedUnion("outcome", [
  z.object({ outcome: z.literal("existing-overlays") }),
  z.object({ outcome: z.literal("generated"), output: z.string() }),
]);

export function registerStorytellerCtc(registry: CapabilityRegistry) {
  const available =
    process.platform === "linux" && existsSync(fileURLToPath(worker));
  registry.register({
    descriptor: {
      id: "feylore.storyteller.ctc",
      pluginId: "feylore.storyteller",
      implementationVersion: "0.2.18",
      contractVersion: 1,
      stage: "enhancement",
      operation: "align-emissions",
      modules: ["books"],
      formats: ["epub"],
      positions: ["primary"],
      dependencies: [],
      incompatibilities: [],
      permissions: [],
      resource: "publication-alignment",
      cancellation: "cooperative",
      available,
      unavailableReason: available
        ? undefined
        : "Optional Storyteller processor is not installed",
      configuration: { language: "en", granularity: "sentence" },
    },
    input,
    configuration,
    output,
    async execute(request, settings, signal) {
      const staged = input.parse(request);
      const result = output.parse(
        await runBoundedProcessor(
          worker,
          {
            ...staged,
            ...configuration.parse(settings),
          },
          staged.workspace,
          { ...limits, maxBytes: staged.maxBytes },
          signal,
        ),
      );
      if (result.outcome === "generated") {
        const validation = await validatePublication(
          registry,
          {
            file: result.output,
            workspace: staged.workspace,
            purpose: "media-overlay",
          },
          signal,
        );
        if (!validation.valid) throw new Error("alignment_conformance_failed");
      }
      return result;
    },
  });
  const emitInput = input
    .pick({ tracks: true, workspace: true, maxBytes: true })
    .extend({
      audioSha256: z.array(sha256).min(1).max(9999),
    });
  const emitOutput = z.object({
    outcome: z.literal("generated"),
    emissions: z.string(),
    model: z.string(),
    variant: z.string(),
    language: z.string(),
    dtype: z.string(),
    modelPackageVersion: z.string(),
    ghostStoryVersion: z.string(),
    evidence: input.shape.evidence.element
      .extend({ identity: z.record(z.string(), z.unknown()) })
      .array()
      .min(1),
  });
  for (const mode of ["remote", "local"] as const) {
    const enabled =
      installed() &&
      (mode === "remote"
        ? Boolean(
            process.env.FEYLORE_CTC_SERVER_URL &&
            process.env.FEYLORE_CTC_API_KEY_FILE &&
            process.env.FEYLORE_CTC_ALLOW_AUDIO_UPLOAD === "true",
          )
        : process.env.FEYLORE_CTC_LOCAL === "true");
    registry.register({
      descriptor: {
        id: "feylore.storyteller.emit-" + mode,
        pluginId: "feylore.storyteller",
        implementationVersion: "0.2.18",
        contractVersion: 1,
        stage: "enhancement",
        operation: "emit-acoustic-probabilities",
        modules: ["audiobooks"],
        formats: ["audio"],
        positions: ["primary"],
        dependencies: [],
        incompatibilities: [],
        permissions: [],
        resource: "publication-alignment",
        cancellation: "cooperative",
        available: enabled,
        unavailableReason: enabled
          ? undefined
          : "Processor or installation-level inference authorization unavailable",
        configuration: ctcPolicySchema.parse({ mode }),
      },
      input: emitInput,
      output: emitOutput,
      configuration: ctcPolicySchema,
      async execute(raw, settings, signal) {
        const staged = emitInput.parse(raw),
          policy = ctcPolicySchema.parse(settings);
        if (policy.mode !== mode) throw new Error("emission_mode_mismatch");
        return runBoundedProcessor(
          emitter,
          {
            ...staged,
            mode,
            model: policy.model,
            language: policy.language,
            dtype: policy.precision,
            device: policy.device,
            batchSize: policy.batchSize,
            concurrency: policy.decodingConcurrency,
            ...(mode === "remote" ? await remoteSettings() : {}),
            ...limits,
            maxBytes: staged.maxBytes,
          },
          staged.workspace,
          { ...limits, maxBytes: staged.maxBytes },
          signal,
        );
      },
    });
  }
}
