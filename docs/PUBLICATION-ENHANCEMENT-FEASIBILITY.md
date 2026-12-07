# EPUB Media Overlay alignment feasibility

## ING-15 implementation evidence

The selected version is now pinned to `@storyteller/align@0.2.18` with `@storyteller/ghost-story@0.3.5` in an independent npm lockfile under `processors/storyteller`. The exported emission, markup and CTC functions work on Linux amd64. Their dependency closure includes native ONNX and commercial transcription SDK packages even for remote emission or alignment-only use. The optional `storyteller-processor` Docker target contains that closure. The default `production` target excludes it. The full Storyteller application is absent.

### Deployment and administration

Build the optional target locally with `docker build --target storyteller-processor -t feylore:ctc .`. It runs the existing unified application supervisor and workers against the existing PostgreSQL and pg-boss installation. `compose.ctc.yaml` supplies an opt-in build overlay and a file-backed API credential. Use it with the normal Compose file and set `FEYLORE_IMAGE=feylore:ctc` when building. Remote inference is the recommended configuration. Set `FEYLORE_CTC_SERVER_URL` to an explicitly configured IP literal and port, `CTC_API_KEY_FILE` to a protected host file and `FEYLORE_CTC_ALLOW_AUDIO_UPLOAD=true` only after administrator authorization. HTTP is appropriate for a trusted private network. Protect credentials and audio with HTTPS when crossing untrusted networks. DNS names currently fail closed.

Stage 07 uses existing module policies and ingestion profile snapshots. It exposes disabled, remote, local and precomputed modes, language, model family, precision, local device/batch/decoder limits, granularity, retention, failure policy and automatic enhancement. Automatic processing defaults off. Explicit confirmed pairs contain a canonical book ID and audiobook representation ID. Manual requests use `POST /api/v1/ingest/items/:id/align` with an owned published EPUB intake and audiobook representation. Connection testing uses `POST /api/v1/processing/ctc/test`. Capability discovery returns explicit unavailable states when the processor or inference authorization is absent.

Local inference requires `FEYLORE_CTC_LOCAL=true` and explicitly provisioned models in the read-only model mount. Network access is denied by the local emitter. Missing models cannot initiate downloads there. Provision through the upstream `ghost-story install ctc-model quartznet15x5 --language en --device cpu` command as a separate administrator action. CPU, CUDA and WebGPU configuration is exposed. GPU drivers, device passthrough and runtime compatibility require host-specific validation. ARM64 and GPU inference have not received acceptance here.

Only MMS and QuartzNet character models are offered. Upstream CTC alignment rejects subword emissions from Citrinet. Languages are checked against the pinned Ghost Story model catalog before inference. CPU requires fp32.

### Ownership and artifacts

`ingest.align` uses existing durable execution ownership, cancellation, bounded retries and the independent `publication-alignment` resource class. Sources publish before alignment. The generated EPUB re-enters existing derivative intake with canonical identity retained, managed destination authorization, source retention and conformance validation. Original audio bytes are embedded without transcoding. Publications with existing Media Overlays are preserved. Unread text is retained and automatic exclusion is disabled.

Upstream binary emissions and identity sidecars are retained with ordered file IDs, SHA-256 content evidence, model variant/package version, language, precision and configuration. Alignment checks binary headers, frame lengths and digests. A retry can reuse verified emissions. Workspace reservations share ingestion quotas and free-space admission. Cleanup preserves retained evidence and artifacts required by unfinished derivative intake.

Authorized imports use a configured read-only storage mount selected by `FEYLORE_CTC_IMPORT_STORAGE_ID`. Administrators place `0001.emissions`, `0001.identity` and subsequent ordered pairs inside a UUID directory. `provenance.json` supplies the emitter result metadata, `representationId` and ordered `fileIds`. Submit that UUID as `importId`. Existing verified evidence can be selected with `emissionsArtifactId`. Public clients never provide filesystem paths.

### Observed acceptance

Linux Docker amd64, Node 26 and PostgreSQL 16 were used with a public two-chapter Moby-Dick text/audio fixture from IDPF epub3-samples. Remote Ghost Story ran in a separate container sharing an isolated network namespace. Only public fixture audio was sent.

| Measurement | Observed value |
| --- | --- |
| Initial core image filesystem size | 316,073,278 bytes |
| Initial optional image filesystem size | 537,544,485 bytes |
| Explicitly provisioned model storage | 191,290,243 bytes |
| Source audio | 9,131,982 bytes, 1,436.433 seconds |
| Standalone remote emission, 2 CPUs | 126.727 seconds |
| Emissions plus identity | 4,168,242 bytes |
| Offline alignment and packaging | 1.805 seconds, 391,598,080 bytes peak RSS |
| Generated EPUB | 9,148,735 bytes before EOF rounding correction |
| Application remote alignment task | 47.400 seconds including inference and validation |
| Application precomputed import task | 9.180 seconds |
| Remote server peak cgroup memory | 628,060,160 bytes |
| Remote server accumulated CPU | 196.668 seconds across acceptance |

These image measurements precede the final adapter edits. A root filesystem scan found no ONNX runtime, Whisper artifacts, speech weights, align or ghost-story package in the core image. The initial scan as the runtime user encountered protected directories and was repeated successfully as root.

The generated EPUB passed the existing epubcheck-standalone capability with zero errors and warnings. Embedded audio SHA-256 matched its source. Generated text/resource references and 172 clips were inspected. Representative reference timing differences included chapter two starting at 885.260 seconds against 885.000 seconds in the source overlay. Sentence starts sampled in chapter one differed by roughly 0.08 to 0.51 seconds. Frame rounding initially put the final clip 7 ms past audio EOF. The adapter now clamps overruns of at most one 20 ms frame, and verifies actual source duration and embedded audio digest before publication.

The real application remote and precomputed-import acceptance tests each passed and produced two file representations of one canonical book while retaining the source EPUB and audiobook. A replay regression initially encountered a conflict after output cleanup. Replay now verifies the already-published derivative and the regression passed, completing the repeated task in 49 ms with one child representation. Type checking passed. Targeted capability and administration tests passed 6/6. Scoped ESLint passed. Windows tests initially encountered sandbox subprocess restrictions and passed after approved execution.

Killed-owner recovery, cancellation during inference, word-level quality, desktop/mobile administration inspection, full-book synchronization quality and hardware acceleration still require dedicated acceptance. The full suite has not been run.

### Distribution review remains open

The align package declares MIT, while ghost-story declares GPL-3.0 and the optional package closure contains additional licenses. Official processor distribution requires a complete corresponding-source and notice review for the combined image. Model terms also require checkpoint-specific review. Storyteller's English QuartzNet mirror declares CC-BY-4.0, while NVIDIA's older NGC listing describes NGC terms. The downloaded registry checkpoint must be tied to its precise upstream revision and redistribution terms before bundling weights. Models are currently provisioned outside images. No official optional processor has been published. See [Storyteller model card](https://huggingface.co/storyteller-platform/quartznet15x5-en/blob/main/README.md) and [NVIDIA model listing](https://catalog.ngc.nvidia.com/orgs/nvidia/nemo/models/stt_en_quartznet15x5).

The original assessment below remains as the preimplementation record.

Assessment on 2026-12-06 for ING-15.03. This is an implementation decision gate, not an implemented enhancement. The conversion milestone is committed and the working tree was clean at `88d1d13` before this assessment.

## Programmatic boundary

Published `@storyteller/align@0.2.17` (MIT, Node >=24) exports `processAudiobook`, `transcribe`, `emit`, `markup`, `align` and `ctcAlign` as separate Node functions. Its CLI offers `process`, `transcribe` or `emit`, `markup`, and `align` steps; explicit intermediate directories can retain processed audio, transcriptions/emissions and marked-up EPUB across retries. `ctcAlign` consumes precomputed emissions and an audiobook directory; `align` consumes transcriptions. Both produce an EPUB with Media Overlays (or an experimental Readium Guided Navigation Package). The package's declared runtime dependencies include `@storyteller/epub`, `@storyteller/audiobooks`, `@storyteller/ghost-story`, `node-gyp-build` and text segmentation libraries. Storyteller's published type declarations expose abort signals and progress callbacks for these stages. The existing Feylore `@storyteller/epub@1.1.1` alone does not generate alignment evidence.

## Deployment impact

`@storyteller/align@0.2.17` declares **27 direct dependencies** and an unpacked package size of **1,633,435 bytes**. Its direct `@storyteller/ghost-story@0.3.5` dependency is **GPL-3.0** and pulls in `onnxruntime-node@1.30.0`, `@huggingface/transformers`, cloud speech SDKs and an optional MLX package. npm reports **301,068,136 unpacked bytes** for `onnxruntime-node` alone. These are package metadata, not a measured incremental Feylore image size. Packaging this closure in the default image would be a substantial runtime and license review; separate service deployment still needs its own license and distribution assessment.

The CTC inference path needs model weights as well as `ffmpeg`/`ffprobe` (already present in Feylore's production image). `ghost-story` downloads the model on demand and caches it under the host's application data directory; a deterministic offline deployment would need an explicitly provisioned, versioned model store and checksum/license review. The older transcription path can download a `whisper.cpp` binary and model. Neither automatic download belongs in the default Feylore conversion/enhancement worker. CPU inference is available; CUDA, WebGPU, DirectML or MLX can accelerate supported hosts. GPU is optional. Local CPU alignment still needs separate heavy-work admission, CPU/RAM/disk limits and persistent intermediate storage.

The upstream Storyteller server documentation gives **8 GB RAM**, **10 GB base storage** and approximately **1 GB per book** as minimum planning figures, with final aligned EPUBs around **300 MB**. It reports roughly **1–4 hours per ordinary book** on relatively modern hardware for its earlier transcription-based workflow. Its newer QuartzNet CTC blog reports substantially faster model processing on specific hardware, but those figures are not Feylore benchmarks and do not establish end-to-end throughput here. No local alignment run, peak memory measurement or Linux amd64 acceptance has been performed. Storage must also account for original audiobook, working audio, model, emissions/transcriptions and output EPUB. Model weights and their individual redistribution terms have not been audited.

## Integration choices to decide before implementation

1. **Separate, opt-in alignment processor:** Keep Feylore's unified default image unchanged. A separately installed, pinned Storyteller alignment service performs heavy inference with explicitly provisioned models; Feylore owns authorization, companion selection, durable task/fence, artifact ingestion, validation and policy. This needs a defined authenticated service boundary, deployment/support policy and license review.
2. **Precomputed alignment evidence:** Accept emissions or time-aligned transcription from a user-managed trusted processor, then use Storyteller's markup/align APIs in a bounded plugin. This avoids model inference in Feylore but still imports the alignment package's declared dependency closure unless its packaging can be separated safely. Evidence format, provenance and quality gates need specification.
3. **Default-image inference:** Bundle `@storyteller/align`, `ghost-story`, native ONNX runtime and versioned model files. This is the largest image, memory, storage and redistribution commitment and needs deliberate approval before code or Docker changes.

Automatic enhancement should remain disabled. Existing EPUB and audiobook representations must remain independently owned and usable; title similarity alone cannot authorize a narration companion. The existing registry, Stage 07 policy, resource admission, durable jobs, artifact ownership and epubcheck capability are appropriate integration points after a deployment choice. ING-15.01–.02 and .04–.09, TASK-03 and the Stage 07 administration acceptance are still open. No Media Overlay generation capability is advertised by Feylore at this gate.

Sources: [Storyteller align package](https://www.npmjs.com/package/%40storyteller/align), [Storyteller ghost-story package](https://www.npmjs.com/package/%40storyteller/ghost-story), [ghost-story runtime and model cache](https://storyteller-platform.dev/libraries/ghost-story/), [Storyteller alignment resource guidance](https://storyteller-platform.dev/docs/managing/aligning/), [minimum resource guidance](https://storyteller-platform.dev/docs/installation/resources/), [CTC and QuartzNet update](https://storyteller-platform.dev/blog/20260920_quartznet/). npm metadata was inspected with `npm view` and published TypeScript declarations were read from the package tarball without installing the package.
