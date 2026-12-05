import fs from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";

// Official, unmodified binaries and corresponding source, pinned together.
const release = "26.06",
  base = `https://github.com/ip7z/7zip/releases/download/${release}/`;
const assets = {
  x64: [
    "7z2606-linux-x64.tar.xz",
    "2b539cf067b2ad48e1baa5093dbaa8818b73542d1222a0ffde9dc5f2922ea62e",
  ],
  arm64: [
    "7z2606-linux-arm64.tar.xz",
    "edcc408aacce77da5223728f2eceb5e9f6dc713b8a9df934ad21e2a7f7560627",
  ],
};
if (process.platform !== "linux" || !assets[process.arch])
  throw Error(
    "Install official 7-Zip 26.06+ on Windows; automatic packaging supports Linux x64/arm64",
  );
const target = path.resolve(process.argv[2] ?? ".cache/archive-reader");
const temporary = await fs.mkdtemp(
  path.join(os.tmpdir(), "feylore-reader-install-"),
);
async function download(name, hash) {
  const response = await fetch(base + name, {
    signal: AbortSignal.timeout(60000),
  });
  if (!response.ok) throw Error("Official archive reader download failed");
  const chunks = [];
  let size = 0;
  for await (const chunk of response.body) {
    size += chunk.length;
    if (size > 16 * 1024 ** 2)
      throw Error("Official reader download size limit");
    chunks.push(chunk);
  }
  const bytes = Buffer.concat(chunks);
  if (
    bytes.length > 16 * 1024 ** 2 ||
    createHash("sha256").update(bytes).digest("hex") !== hash
  )
    throw Error("Official archive reader digest mismatch");
  const file = path.join(temporary, name);
  await fs.writeFile(file, bytes, { flag: "wx" });
  return file;
}
try {
  const [name, hash] = assets[process.arch];
  const binary = await download(name, hash);
  const source = await download(
    "7z2606-src.tar.xz",
    "a4e374c8f864f51df48c2cfd0e1413ec3b2ea030deae852d6a655402ebb61ac4",
  );
  execFileSync("tar", [
    "-xJf",
    source,
    "-C",
    temporary,
    "DOC/copying.txt",
    "DOC/unRarLicense.txt",
  ]);
  execFileSync("tar", ["-xJf", binary, "-C", temporary]);
  await fs.mkdir(target, { recursive: true });
  for (const file of ["7zz", "License.txt", "readme.txt", "History.txt"])
    await fs.copyFile(path.join(temporary, file), path.join(target, file));
  await fs.copyFile(source, path.join(target, "7zip-source.tar.xz"));
  for (const file of ["copying.txt", "unRarLicense.txt"])
    await fs.copyFile(
      path.join(temporary, "DOC", file),
      path.join(target, file),
    );
  await fs.chmod(path.join(target, "7zz"), 0o755);
  execFileSync(path.join(target, "7zz"), ["i"], { stdio: "ignore" });
  console.log(
    `Installed official 7-Zip ${release} (${process.arch}), notices and matching source in ${target}`,
  );
} finally {
  // mkdtemp returns a dedicated directory created by this process.
  await fs.rm(temporary, { recursive: true, force: true });
}
