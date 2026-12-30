import { crc32 } from "node:zlib";
import { fileURLToPath } from "node:url";
import {
  archiveReaderAvailability,
  inspectNativeArchive,
  nativeArchiveChunks,
} from "../dist/server/server/modules/media-extraction/archive-reader.js";

const signal = AbortSignal.timeout(60000),
  version = await archiveReaderAvailability(signal);
for (const format of ["rar", "7z"]) {
  const file = fileURLToPath(
    new URL(`../resources/archive-reader/smoke.${format}`, import.meta.url),
  );
  const entries = await inspectNativeArchive(
    file,
    format,
    {
      INGEST_ARCHIVE_MAX_BYTES: 10000,
      INGEST_ARCHIVE_MAX_ENTRIES: 10,
      INGEST_ARCHIVE_MAX_DEPTH: 4,
      INGEST_ARCHIVE_MAX_EXPANDED_BYTES: 10000,
      INGEST_TEMP_MAX_BYTES: 10000,
    },
    signal,
  );
  if (entries.length !== 1 || entries[0].name !== "smoke.txt")
    throw Error("Reader packaging fixture inspection failed");
  const buffers = [];
  for await (const b of nativeArchiveChunks(file, entries[0], signal))
    buffers.push(b);
  const bytes = Buffer.concat(buffers);
  if (
    bytes.toString() !== "Feylore archive reader\n" ||
    crc32(bytes) !== entries[0].crc
  )
    throw Error("Reader packaging integrity check failed");
  console.log(
    `${process.platform}/${process.arch}: official 7-Zip ${version} ${format} inspection, process limits and CRC-verified stdout extraction passed`,
  );
}
