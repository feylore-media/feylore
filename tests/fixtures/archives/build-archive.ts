import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { crc32 } from "node:zlib";
import { createCipheriv, pbkdf2Sync } from "node:crypto";

const exec = promisify(execFile);
async function cleanupFixture(root: string) {
  if (
    path.dirname(path.resolve(root)) !== path.resolve(os.tmpdir()) ||
    !path.basename(root).startsWith("feylore-7z-fixture-")
  )
    throw Error("Refusing cleanup outside owned fixture directory");
  await fs.rm(root, { recursive: true, force: true });
}
const u32 = (n: number) => {
  const b = Buffer.alloc(4);
  b.writeUInt32LE(n);
  return b;
};
const u16 = (n: number) => {
  const b = Buffer.alloc(2);
  b.writeUInt16LE(n);
  return b;
};
export function buildRar4(files: Record<string, Buffer>) {
  const header = (body: Buffer) =>
    Buffer.concat([u16(crc32(body) & 65535), body]);
  const parts: Buffer[] = [
    Buffer.from("526172211a0700", "hex"),
    header(
      Buffer.concat([Buffer.from([0x73]), u16(0), u16(13), Buffer.alloc(6)]),
    ),
  ];
  for (const [name, data] of Object.entries(files)) {
    const n = Buffer.from(name);
    parts.push(
      header(
        Buffer.concat([
          Buffer.from([0x74]),
          u16(0x8000),
          u16(32 + n.length),
          u32(data.length),
          u32(data.length),
          Buffer.from([3]),
          u32(crc32(data)),
          u32(0),
          Buffer.from([20, 0x30]),
          u16(n.length),
          u32(0o100644),
          n,
        ]),
      ),
      data,
    );
  }
  parts.push(header(Buffer.concat([Buffer.from([0x7b]), u16(0), u16(7)])));
  return Buffer.concat(parts);
}
const vint = (n: number) => {
  const bytes: number[] = [];
  do {
    const byte = n % 128;
    n = Math.floor(n / 128);
    bytes.push(byte | (n ? 128 : 0));
  } while (n);
  return Buffer.from(bytes);
};
const block = (body: Buffer) => {
  const encoded = Buffer.concat([vint(body.length), body]);
  return Buffer.concat([u32(crc32(encoded)), encoded]);
};
/** Independent deterministic stored RAR5 fixture builder from RARLAB's public
 * container specification; no UnRAR source or compression encoder is used. */
export function buildRar(
  files: Record<string, Buffer>,
  options: {
    encrypted?: boolean;
    mode?: number;
    declaredSize?: number;
    volume?: boolean;
  } = {},
) {
  const result: Buffer[] = [
    Buffer.from("526172211a070100", "hex"),
    block(Buffer.from([1, 0, options.volume ? 1 : 0])),
  ];
  for (const [name, bytes] of Object.entries(files)) {
    const filename = Buffer.from(name),
      salt = Buffer.alloc(16, 1),
      iv = Buffer.alloc(16, 2);
    let extra = Buffer.alloc(0),
      data = bytes;
    if (options.encrypted) {
      const cryptoRecord = Buffer.concat([
        vint(1),
        vint(0),
        vint(0),
        Buffer.from([15]),
        salt,
        iv,
      ]);
      extra = Buffer.concat([vint(cryptoRecord.length), cryptoRecord]);
      const cipher = createCipheriv(
        "aes-256-cbc",
        pbkdf2Sync("fixture-password", salt, 1 << 15, 32, "sha256"),
        iv,
      );
      cipher.setAutoPadding(false);
      const padded = Buffer.alloc(Math.ceil(bytes.length / 16) * 16);
      bytes.copy(padded);
      data = Buffer.concat([cipher.update(padded), cipher.final()]);
    }
    const body = Buffer.concat([
      vint(2),
      vint(extra.length ? 3 : 2),
      ...(extra.length ? [vint(extra.length)] : []),
      vint(data.length),
      vint(4),
      vint(options.declaredSize ?? bytes.length),
      vint(options.mode ?? 0o100644),
      u32(crc32(bytes)),
      vint(0),
      vint(1),
      vint(filename.length),
      filename,
      extra,
    ]);
    result.push(block(body), data);
  }
  result.push(block(Buffer.from([5, 0, 0])));
  return Buffer.concat(result);
}
export async function build7z(
  files: Record<string, Buffer>,
  options: {
    encrypted?: boolean;
    headerEncryption?: boolean;
    rename?: [string, string];
  } = {},
) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "feylore-7z-fixture-"));
  try {
    const input = path.join(root, "input"),
      archive = path.join(root, "fixture.7z");
    await fs.mkdir(input);
    for (const [name, bytes] of Object.entries(files)) {
      const full = path.join(input, name);
      if (!full.startsWith(input + path.sep))
        throw Error("Use rename for unsafe fixture names");
      await fs.mkdir(path.dirname(full), { recursive: true });
      await fs.writeFile(full, bytes);
      await fs.utimes(full, new Date(0), new Date(0));
    }
    const exe = process.env.ARCHIVE_READER_PATH;
    if (!exe)
      throw Error("Actual configured 7-Zip reader required for fixtures");
    await exec(
      exe,
      [
        "a",
        "-t7z",
        "-mx=1",
        "-mmt=1",
        "-mtm=off",
        "-mtc=off",
        "-mta=off",
        ...(options.encrypted
          ? [
              "-pfixture-password",
              `-mhe=${options.headerEncryption ? "on" : "off"}`,
            ]
          : []),
        archive,
        ".",
      ],
      { cwd: input, windowsHide: true },
    );
    if (options.rename)
      await exec(exe, ["rn", archive, ...options.rename], {
        windowsHide: true,
      });
    return await fs.readFile(archive);
  } finally {
    await cleanupFixture(root);
  }
}

export async function buildMemoryLimit7z() {
  const bytes = await build7z({ "payload.mp3": Buffer.alloc(4096, 65) }),
    offset = 32 + Number(bytes.readBigUInt64LE(12));
  let header = Buffer.from(bytes.subarray(offset));
  const codec = header.indexOf(Buffer.from("212101", "hex")),
    unpack = header.indexOf(Buffer.from("0c9000", "hex"));
  if (codec < 0 || unpack < 0)
    throw Error("Pinned fixture coder layout changed");
  header[codec + 3] = 40; // 4 GiB LZMA2 dictionary, never materialized in the test.
  header = Buffer.concat([
    header.subarray(0, unpack),
    Buffer.from("0cf100000040", "hex"),
    header.subarray(unpack + 3),
  ]); // 5 GiB declared output.
  const result = Buffer.concat([bytes.subarray(0, offset), header]);
  result.writeBigUInt64LE(BigInt(header.length), 20);
  result.writeUInt32LE(crc32(header), 28);
  result.writeUInt32LE(crc32(result.subarray(12, 32)), 8);
  return result;
}
