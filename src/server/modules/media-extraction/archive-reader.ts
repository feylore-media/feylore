import fs from "node:fs/promises";
import path from "node:path";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { crc32 } from "node:zlib";
import {
  ArchiveSafetyError,
  PublicationCapabilityUnavailableError,
} from "./errors.js";
import type { ArchiveEntry, ArchiveLimits } from "./archive.js";

export const ARCHIVE_READER_VERSION = "26.06";

function settings() {
  const executable =
    process.env.ARCHIVE_READER_PATH ??
    (process.platform === "win32"
      ? path.join(
          process.env.ProgramFiles ?? "C:/Program Files",
          "7-Zip/7z.exe",
        )
      : "/usr/local/bin/7zz");
  const memory = Number(process.env.ARCHIVE_READER_MEMORY_MIB ?? 512);
  const timeout = Number(process.env.ARCHIVE_READER_TIMEOUT_MS ?? 30000);
  if (
    !path.isAbsolute(executable) ||
    !Number.isInteger(memory) ||
    memory < 64 ||
    memory > 2048 ||
    !Number.isInteger(timeout) ||
    timeout < 100 ||
    timeout > 300000
  ) {
    throw new PublicationCapabilityUnavailableError(
      "Invalid archive reader configuration",
    );
  }
  return { executable, memory, timeout };
}

/** Decoder processes never receive an output directory. The application owns
 * stdout, all output paths, limits, and cancellation. */
export async function* readerOutput(
  args: string[],
  signal: AbortSignal,
  max: number,
  executionLimits?: { timeoutMs: number },
) {
  signal.throwIfAborted();
  const { executable, memory, timeout: defaultTimeout } = settings();
  const timeout = executionLimits?.timeoutMs ?? defaultTimeout;
  if (!Number.isSafeInteger(timeout) || timeout < 100 || timeout > 86_400_000) {
    throw new PublicationCapabilityUnavailableError(
      "Invalid reader execution limit",
    );
  }
  const command =
    process.platform === "win32"
      ? path.join(
          process.env.SystemRoot ?? "C:/Windows",
          "System32/WindowsPowerShell/v1.0/powershell.exe",
        )
      : "/usr/bin/prlimit";
  const invocation =
    process.platform === "win32"
      ? [
          "-NoLogo",
          "-NoProfile",
          "-NonInteractive",
          "-ExecutionPolicy",
          "Bypass",
          "-File",
          path.resolve("resources/archive-reader/windows-job.ps1"),
          "-Executable",
          executable,
          "-ArgumentsBase64",
          Buffer.from(JSON.stringify(args)).toString("base64"),
          "-MemoryBytes",
          String(memory * 1024 ** 2),
          "-TimeoutMs",
          String(timeout),
        ]
      : [
          `--as=${memory * 1024 ** 2}`,
          `--cpu=${Math.ceil(timeout / 1000)}`,
          "--",
          executable,
          ...args,
        ];
  const child = spawn(command, invocation, {
    windowsHide: true,
    stdio: ["ignore", "pipe", "pipe"],
    env: { ...process.env, LANG: "C.UTF-8", LC_ALL: "C.UTF-8" },
  });
  let failure: Error | undefined;
  let errors = 0;
  let size = 0;
  const diagnostics: Buffer[] = [];
  child.on("error", () => {
    failure = new PublicationCapabilityUnavailableError(
      "Archive reader process unavailable",
    );
  });
  const done = once(child, "close")
    .then(([code]) => code as number | null)
    .catch(() => null);
  const stop = () => {
    child.kill("SIGKILL");
  };
  const timer = setTimeout(() => {
    failure = new ArchiveSafetyError("Archive reader time limit");
    stop();
  }, timeout + 10000);
  const abort = () => {
    failure = new ArchiveSafetyError("Archive reader cancelled");
    stop();
  };
  signal.addEventListener("abort", abort, { once: true });
  child.stderr.on("data", (data: Buffer) => {
    errors += data.length;
    if (errors <= 65536) diagnostics.push(data);
    if (errors > 65536) {
      failure = new ArchiveSafetyError("Archive reader diagnostic limit");
      stop();
    }
  });
  try {
    for await (const data of child.stdout) {
      signal.throwIfAborted();
      size += data.length;
      if (size > max) {
        throw new ArchiveSafetyError(
          "Archive expanded beyond declared size or listing limit",
        );
      }
      yield data as Buffer;
    }
    const code = await done;
    if (failure) throw failure;
    if (code !== 0) {
      throw Object.assign(
        new ArchiveSafetyError(
          /(?:Can't allocate required memory|not enough memory|Out of memory)/i.test(
            Buffer.concat(diagnostics).toString("utf8"),
          )
            ? "Archive reader memory limit"
            : "Archive reader rejected encrypted, corrupt or unsupported data",
        ),
        { readerExitCode: code },
      );
    }
  } finally {
    clearTimeout(timer);
    signal.removeEventListener("abort", abort);
    stop();
    await done;
  }
}

async function text(args: string[], signal: AbortSignal, max: number) {
  const parts: Buffer[] = [];
  for await (const data of readerOutput(args, signal, max)) parts.push(data);
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(
      Buffer.concat(parts),
    );
  } catch {
    throw new ArchiveSafetyError("Invalid archive listing encoding");
  }
}

export async function archiveReaderAvailability(
  signal = new AbortController().signal,
) {
  const { executable } = settings();
  try {
    await fs.access(executable);
  } catch {
    throw new PublicationCapabilityUnavailableError(
      "7-Zip archive reader unavailable",
    );
  }
  let info: string;
  try {
    info = await text(["i"], signal, 65536);
  } catch {
    signal.throwIfAborted();
    throw new PublicationCapabilityUnavailableError(
      "Archive reader or process limits unavailable",
    );
  }
  const version = /7-Zip[^\r\n]*? (\d+)\.(\d+) /.exec(info);
  if (
    !version ||
    Number(version[1]) < 26 ||
    (Number(version[1]) === 26 && Number(version[2]) < 6) ||
    !/\bRar\s/m.test(info) ||
    !/\bRar5\s/m.test(info) ||
    !/\b7z\s/m.test(info)
  ) {
    throw new PublicationCapabilityUnavailableError(
      "7-Zip 26.06 or newer with RAR and 7Z readers required",
    );
  }
  return `${version[1]}.${version[2]}`;
}

export async function archiveReaderType(file: string, format: "rar" | "7z") {
  const h = await fs.open(file, "r");
  try {
    const b = Buffer.alloc(64);
    await h.read(b, 0, b.length, 0);
    if (
      format === "7z" &&
      b.subarray(0, 6).equals(Buffer.from("377abcaf271c", "hex"))
    ) {
      const size = BigInt((await h.stat()).size);
      if (
        b[6] !== 0 ||
        crc32(b.subarray(12, 32)) !== b.readUInt32LE(8) ||
        32n + b.readBigUInt64LE(12) + b.readBigUInt64LE(20) > size
      ) {
        throw new ArchiveSafetyError("Invalid or split 7Z header");
      }
      return "7z";
    }
    if (
      format === "rar" &&
      b.subarray(0, 8).equals(Buffer.from("526172211a070100", "hex"))
    ) {
      let offset = 12;
      const vint = () => {
        let n = 0;
        let factor = 1;
        for (let i = 0; i < 9 && offset < b.length; i++) {
          const byte = b[offset++]!;
          n += (byte & 127) * factor;
          if (!(byte & 128)) {
            if (!Number.isSafeInteger(n)) break;
            return n;
          }
          factor *= 128;
        }
        throw new ArchiveSafetyError("Invalid RAR header");
      };
      const length = vint();
      const start = offset;
      const type = vint();
      const flags = vint();
      if (
        type !== 1 ||
        flags & ~3 ||
        length > 2 * 1024 ** 2 ||
        start + length > (await h.stat()).size
      ) {
        throw new ArchiveSafetyError("Encrypted or unsupported RAR header");
      }
      if (flags & 1) vint();
      if (flags & 2) vint();
      if (vint() & 1) {
        throw new ArchiveSafetyError("Multivolume RAR is not permitted");
      }
      return "Rar5";
    }
    if (
      format === "rar" &&
      b.subarray(0, 7).equals(Buffer.from("526172211a0700", "hex"))
    ) {
      if (b[9] !== 0x73 || b.readUInt16LE(10) & 0x81) {
        throw new ArchiveSafetyError(
          "Encrypted or multivolume RAR is not permitted",
        );
      }
      return "Rar";
    }
    throw new ArchiveSafetyError("Invalid archive signature");
  } finally {
    await h.close();
  }
}

export async function inspectNativeArchive(
  file: string,
  format: "rar" | "7z",
  limits: ArchiveLimits,
  signal: AbortSignal,
) {
  const version = await archiveReaderAvailability(signal);
  const type = await archiveReaderType(file, format);
  if ((await fs.stat(file)).size > limits.INGEST_ARCHIVE_MAX_BYTES) {
    throw new ArchiveSafetyError("Archive size limit");
  }
  const listing = await text(
    ["l", "-slt", "-slsl", "-ba", "-sccUTF-8", "-p-", `-t${type}`, "--", file],
    signal,
    Math.min(16 * 1024 ** 2, limits.INGEST_ARCHIVE_MAX_ENTRIES * 4096 + 16384),
  );
  const entries: ArchiveEntry[] = [];
  let count = 0;
  for (const block of listing
    .replaceAll("\r\n", "\n")
    .replace(/^\n+|\n+$/g, "")
    .split(/\n\n+/)) {
    if (!block) continue;
    if (++count > limits.INGEST_ARCHIVE_MAX_ENTRIES) {
      throw new ArchiveSafetyError("Archive directory limit");
    }
    const fields = new Map<string, string>();
    for (const line of block.split("\n")) {
      const match = /^([A-Za-z][A-Za-z0-9 ]*) = (.*)$/.exec(line);
      if (!match || fields.has(match[1]!)) {
        throw new ArchiveSafetyError("Ambiguous archive listing");
      }
      fields.set(match[1]!, match[2]!);
    }
    const name = fields.get("Path");
    const attributes = fields.get("Attributes") ?? "";
    if (
      !name ||
      Buffer.byteLength(name) > 2048 ||
      [...name].some((c) => c.charCodeAt(0) < 32 || c.charCodeAt(0) === 127) ||
      fields.get("Encrypted") === "+" ||
      fields.get("Anti") === "+" ||
      [...fields].some(
        ([k, v]) =>
          /Link|Alternate Stream|Reparse|Split Before|Split After|Volume Index/i.test(
            k,
          ) &&
          v !== "" &&
          v !== "-",
      ) ||
      /(?:^|\s)[lpsbc][rwxst-]{9}/i.test(attributes)
    ) {
      throw new ArchiveSafetyError(
        "Unsafe, encrypted or special archive entry",
      );
    }
    const folder =
      fields.get("Folder") === "+" ||
      /(?:^|\s)D(?:\s|$)/.test(attributes) ||
      /(?:^|\s)d[rwxst-]{9}/i.test(attributes);
    const size = Number(fields.get("Size"));
    const crc = fields.get("CRC");
    if (
      !/^\d+$/.test(fields.get("Size") ?? "") ||
      !Number.isSafeInteger(size) ||
      (folder && size !== 0) ||
      (!folder && size && !/^[A-Fa-f0-9]{8}$/.test(crc ?? ""))
    ) {
      throw new ArchiveSafetyError("Unsupported archive integrity evidence");
    }
    entries.push({
      name: folder ? name.replace(/\/$/, "") + "/" : name,
      size,
      compressed: 0,
      offset: 0,
      crc: crc ? parseInt(crc, 16) : 0,
      method: 0,
      reader: format,
      readerVersion: version,
    });
  }
  return entries;
}

export async function* nativeArchiveChunks(
  file: string,
  entry: ArchiveEntry,
  signal: AbortSignal,
) {
  if ((await archiveReaderAvailability(signal)) !== entry.readerVersion) {
    throw new PublicationCapabilityUnavailableError(
      "Archive reader version changed; repeat inspection",
    );
  }
  const type = await archiveReaderType(file, entry.reader!);
  yield* readerOutput(
    [
      "x",
      "-so",
      "-spd",
      "-sccUTF-8",
      "-bd",
      "-bb0",
      "-y",
      "-p-",
      "-mmt=1",
      `-smemx${settings().memory}m`,
      `-t${type}`,
      "--",
      file,
      entry.name,
    ],
    signal,
    entry.size,
  );
}
