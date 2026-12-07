import { mkdtemp, readdir, readFile, rm, stat } from "node:fs/promises";
import { join, parse } from "node:path";
import { homedir } from "node:os";
import { configuredEndpoint, endpointAgent } from "./endpoint.mjs";
import { emit } from "@storyteller/align";
import { hashFile, resolveRemoteCtcRun } from "@storyteller/ghost-story";
import {
  CTC_MODEL_PACKAGES,
  ctcModelLanguages,
  resolveCtcModelVariant,
} from "@storyteller/ghost-story/constants";

// One bounded child handles one request. All upstream fetches pass through
// this origin and byte budget, including polling, downloads and cancellation.
function restrictNetwork(server, signal, maxBytes) {
  const nativeFetch = globalThis.fetch;
  const dispatcher = server ? endpointAgent(server) : undefined;
  let received = 0;
  globalThis.fetch = async (input, init) => {
    const url = new URL(input);
    if (
      !server ||
      url.origin !== server.origin ||
      !url.pathname.startsWith("/v1/")
    )
      throw new Error("destination_unavailable");
    const response = await nativeFetch(url, {
      ...init,
      dispatcher,
      redirect: "error",
      signal:
        init?.method === "DELETE"
          ? AbortSignal.timeout(750)
          : init?.signal
            ? AbortSignal.any([signal, init.signal])
            : signal,
    });
    if (!response.body) return response;
    const body = response.body.pipeThrough(
      new TransformStream({
        transform(bytes, controller) {
          received += bytes.byteLength;
          if (received > maxBytes) throw new Error("response_byte_limit");
          controller.enqueue(bytes);
        },
      }),
    );
    return new Response(body, {
      status: response.status,
      headers: response.headers,
    });
  };
}

export async function produce(
  request,
  cancellation = new AbortController().signal,
) {
  const { mode, language, model, dtype, device, batchSize, concurrency } =
    request;
  const locale = new Intl.Locale(language);
  if (
    !["quartznet15x5", "mms"].includes(model) ||
    !ctcModelLanguages(model).includes(locale.language)
  )
    throw new Error("unsupported_model_language");
  const signal = AbortSignal.any([
    cancellation,
    AbortSignal.timeout(request.timeoutMs),
  ]);
  const options = { language: locale, model, dtype, signal };
  let variant;
  if (mode === "remote") {
    const url = configuredEndpoint(request.serverUrl);
    if (!request.apiKey || (!request.probe && !request.allowAudioUpload))
      throw new Error("remote_audio_not_authorized");
    restrictNetwork(url, signal, request.probe ? 65536 : request.maxBytes);
    const run = await resolveRemoteCtcRun(
      { url: url.origin, apiKey: request.apiKey },
      { model, language: locale.language, dtype },
      signal,
    );
    variant = resolveCtcModelVariant(
      model,
      locale.language,
      run.device,
      run.dtype,
    );
    if (variant !== run.variant || dtype !== run.dtype)
      throw new Error("remote_model_mismatch");
    if (request.probe)
      return {
        outcome: "available",
        variant,
        device: run.device,
        dtype: run.dtype,
      };
    Object.assign(options, {
      engine: "ctc-server",
      serverUrl: url.origin,
      serverApiKey: request.apiKey,
    });
  } else if (mode === "local") {
    restrictNetwork(null, signal, 0);
    variant = resolveCtcModelVariant(model, locale.language, device, dtype);
    const modelPackage = CTC_MODEL_PACKAGES[variant];
    const directory = join(
      homedir(),
      ".local",
      "share",
      "ghost-story",
      "models",
      modelPackage.subdir,
    );
    const present = await stat(join(directory, modelPackage.entryFile)).then(
      (file) => file.isFile(),
      () => false,
    );
    if (!present) return { outcome: "missing-model" };
    if (request.probe) return { outcome: "available", variant, device, dtype };
    Object.assign(options, {
      engine: "ctc-local",
      device,
      batchSize,
      concurrency,
    });
  } else throw new Error("invalid_emission_mode");
  const names = (await readdir(request.tracks)).sort();
  if (!names.length || names.length > 9999)
    throw new Error("invalid_track_count");
  const evidence = [];
  for (const [index, name] of names.entries()) {
    const { name: stem, ext } = parse(name);
    if (
      stem !== String(index + 1).padStart(4, "0") ||
      !/^\.(m4a|m4b|mp3|aac|flac|wav|ogg|opus)$/.test(ext)
    )
      throw new Error("unordered_audio_inputs");
    const file = join(request.tracks, name);
    const audioSha256 = await hashFile(file, signal);
    if (audioSha256 !== request.audioSha256[index])
      throw new Error("audio_identity_changed");
    evidence.push({ extension: ext.slice(1), audioSha256 });
  }
  if (evidence.length !== request.audioSha256.length)
    throw new Error("incomplete_audio_inputs");
  const emissions = await mkdtemp(join(request.workspace, "emissions-"));
  try {
    await emit(request.tracks, emissions, options);
    for (const [index, track] of evidence.entries()) {
      const prefix = join(emissions, parse(names[index]).name);
      const identity = JSON.parse(await readFile(prefix + ".identity", "utf8"));
      if (
        identity.model !== variant ||
        identity.dtype !== dtype ||
        !(await stat(prefix + ".emissions")).size
      )
        throw new Error("emission_identity_mismatch");
      Object.assign(track, {
        identity,
        emissionsSha256: await hashFile(prefix + ".emissions", signal),
      });
    }
    return {
      outcome: "generated",
      emissions,
      evidence,
      model,
      variant,
      language,
      dtype,
      modelPackageVersion: CTC_MODEL_PACKAGES[variant].version,
      ghostStoryVersion: "0.3.5",
    };
  } catch (error) {
    await rm(emissions, { recursive: true, force: true });
    throw error;
  }
}

if (process.send) {
  const cancellation = new AbortController();
  process.once("SIGTERM", () => cancellation.abort());
  process.once("disconnect", () => {
    cancellation.abort();
    setTimeout(() => process.exit(1), 900).unref();
  });
  process.once("message", async (request) => {
    try {
      const result = await produce(request, cancellation.signal);
      if (process.connected) process.send(result);
    } catch {
      if (process.connected) process.send({ outcome: "unavailable" });
    } finally {
      if (process.connected) process.disconnect();
    }
  });
}
