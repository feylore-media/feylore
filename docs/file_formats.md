# Approved media inventory

This is the approved format inventory. Eligibility does not imply every processing operation is implemented. Formats outside this inventory require approval.

| Media category       | Formats                                   |
| -------------------- | ----------------------------------------- |
| eBooks               | EPUB, MOBI, AZW, AZW3, FB2                |
| Documents            | PDF                                       |
| Comics               | CBZ, CBR, CB7                             |
| Audiobooks           | M4B, M4A, MP3, OPUS                       |
| Music                | MP3, FLAC, M4A, AAC, OGG, OPUS, WAV       |
| Movies               | MKV, MP4, AVI, MOV, WEBM, M4V             |
| TV                   | MKV, MP4, AVI, MOV, WEBM, M4V             |
| Podcasts             | MP3, M4A, AAC, OGG, OPUS                  |
| Pictures and artwork | PNG, WEBP, JPG, JPEG                      |
| TTRPG                | PDF, EPUB and supported associated assets |

Palm Database parsing is an internal implementation detail for MOBI, AZW and AZW3. Generic Palm, PDB, PRC and PalmDOC are not supported media formats.

## Associated inputs

These inputs require association with an authorized logical group or parent. They are not automatically published as independent library entries. Recognizing pictures/artwork does not introduce standalone Photos ingestion.

| Category           | Formats                       |
| ------------------ | ----------------------------- |
| Subtitles          | SRT, ASS, SSA, VTT, SUB, IDX  |
| Metadata           | OPF, NFO, JSON, ComicInfo.xml |
| Artwork            | JPG, JPEG, PNG, WEBP          |
| Audio grouping     | CUE                           |
| Playlists          | M3U, M3U8                     |
| Transport archives | ZIP, RAR, 7Z                  |

## Module assignment and operation readiness

The [shared format registry](../src/shared/media-formats.ts) defines candidates, roles and module eligibility. An extension identifies a candidate, not its module or validity. The managed pipeline uses the authorized library/context, persisted policy, signature/container inspection and registered processors. MP3 and M4A cannot choose Music, Audiobooks or Podcasts without that context. PDF does not imply TTRPG classification.

Container recognition, validation, metadata extraction, managed ingestion, playback/rendering, conversion and enhancement are separate capabilities. Authorized byte access does not certify playback or rendering.

| Inputs/context                             | Current managed pipeline behavior                                                                                                                                                                                                                               |
| ------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| EPUB                                       | Bounded ZIP/OPF processing and transactional Books publication                                                                                                                                                                                                  |
| PDF                                        | Header/trailer inspection, explicit filename fallback and Books publication                                                                                                                                                                                     |
| MOBI, AZW, AZW3                            | Bounded internal container/header inspection, filename fallback and Books publication; no generic database-container or DRM/conformance certification                                                                                                           |
| FB2                                        | Bounded UTF-8/UTF-16 XML, namespace/body/title checks, DTD/entity rejection, embedded extraction and Books publication                                                                                                                                          |
| CBZ                                        | Bounded ZIP/CRC verification, optional ComicInfo, Books publication and explicit Comics context where configured                                                                                                                                                |
| M4B, M4A, MP3, OPUS in audiobook libraries | Signature/codec inspection, embedded tags, single-file and explicitly grouped multifile audiobook publication; current fixtures exercise MP3                                                                                                                    |
| CBR, CB7                                   | Bounded native RAR/7Z inspection and CRC verification, optional ComicInfo and original CBR/CB7 publication; requires official 7-Zip 26.06+ and process-limit support; rendering remains separate                                                                                                                                                                                                               |
| Music                                      | Shared ten-stage Artist/Album/track publication; explicit ordered groups, standalone tracks, artwork and sidecar members                                                                                                                                        |
| Movies, TV                                 | Bounded MP4/MOV/M4V atoms, AVI RIFF and Matroska/WebM inspection; shared ten-stage transactional publication, explicit multipart groups, multi-episode files, independent TV episodes and authorized playback manifests; decoder support remains separate       |
| Local Podcasts                             | Approved MP3/M4A/AAC/OGG/OPUS eligibility, registered audio tags, private local Show/Episode publication without feeds, incremental episodes, artwork/sidecars and authorized playback/downloads; current real-worker fixtures exercise MP3                     |
| TTRPG                                      | Explicit library context restricts primary publications to PDF/EPUB; existing Book identities plus user/library resource metadata and associated PDF/EPUB/image assets; bounded authorized browse and Book detail/content links                                 |
| Associated files                           | Explicit authorized groups associate artwork/metadata and applicable audio/video companions; local Podcasts distinguish show and episode artwork, and TTRPG supports owned publication/image assets without independent Works; unassociated inputs enter review |
| ZIP transport                              | Bounded owned extraction and ordinary durable child items with supported explicit or inferred groups; original retained; at most 128 eligible children                                                                                                                  |
| RAR, 7Z transport                          | Bounded owned extraction with the shared 7-Zip reader, automatic/explicit grouping and ordinary durable child items; archives remain non-canonical and retained by default                                                                                                                                                              |

Audio/Music embedded artwork uses bounded ID3 APIC, FLAC-picture and MP4-covr range extraction and ordinary durable companion publication. Ogg/Opus embedded-picture decoding records an unavailable outcome; associated PNG/WEBP/JPG/JPEG remains available. Ordered ID3/MP4 chapter metadata is exposed to playback without treating artwork or sidecars as audio. MP3 has real-worker fixtures; FLAC/MP4 artwork-range fixtures do not certify audio decoding.

Opt-in EPUB conversion uses registered Storyteller upgrading and offline epubcheck-standalone conformance validation; compliant inputs may skip, and failed optional conversion retains/publishes the original. MOBI/AZW/AZW3/FB2 conversion remains unavailable pending Calibre-independent adapters. Enhancement remains unavailable and records a policy skip. See [conversion evidence and remaining pairs](PUBLICATION-CONVERSION.md). Reader/player capabilities require separate validation. Source retention remains the default. See [implementation evidence and remaining requirements](INGESTION-CROSS-MODULE.md).

RAR/7Z reader packaging and real-worker evidence are recorded in [approved archive capabilities](INGESTION-CROSS-MODULE.md#approved-archive-capabilities). Encrypted, multivolume, corrupt, unsafe-path/link/special-entry and over-limit archives are rejected. Missing/outdated readers or process-limit support produce explicit capability-unavailable outcomes. CBR/CB7 bytes are preserved as publication representations; no CBZ conversion or comic rendering is introduced. Windows x64 and Linux amd64/arm64 reader smoke checks use actual decoder processes; Linux arm64 was exercised under Docker emulation, not physical ARM hardware.
