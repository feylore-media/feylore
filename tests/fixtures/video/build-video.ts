import { deflateSync, crc32 } from "node:zlib";
const u32 = (v: number) => {
  const b = Buffer.alloc(4);
  b.writeUInt32BE(v);
  return b;
};
const le = (v: number) => {
  const b = Buffer.alloc(4);
  b.writeUInt32LE(v);
  return b;
};
const box = (type: string, ...data: Buffer[]) => {
  const b = Buffer.concat(data);
  return Buffer.concat([u32(b.length + 8), Buffer.from(type, "latin1"), b]);
};
const chunk = (type: string, ...data: Buffer[]) => {
  const b = Buffer.concat(data);
  return Buffer.concat([
    Buffer.from(type),
    le(b.length),
    b,
    Buffer.alloc(b.length % 2),
  ]);
};
export function buildAvi(color = 1) {
  const avih = Buffer.alloc(56);
  avih.writeUInt32LE(1000000, 0);
  avih.writeUInt32LE(2, 16);
  avih.writeUInt32LE(1, 24);
  avih.writeUInt32LE(2, 32);
  avih.writeUInt32LE(2, 36);
  const strh = Buffer.alloc(56);
  strh.write("vidsDIB ");
  strh.writeUInt32LE(1, 20);
  strh.writeUInt32LE(1, 24);
  strh.writeUInt32LE(2, 32);
  const strf = Buffer.alloc(40);
  strf.writeUInt32LE(40);
  strf.writeInt32LE(2, 4);
  strf.writeInt32LE(2, 8);
  strf.writeUInt16LE(1, 12);
  strf.writeUInt16LE(24, 14);
  strf.writeUInt32LE(16, 20);
  const frames = Buffer.alloc(16, color);
  return chunk(
    "RIFF",
    Buffer.from("AVI "),
    chunk(
      "LIST",
      Buffer.from("hdrl"),
      chunk("avih", avih),
      chunk(
        "LIST",
        Buffer.from("strl"),
        chunk("strh", strh),
        chunk("strf", strf),
      ),
    ),
    chunk(
      "LIST",
      Buffer.from("movi"),
      chunk("00db", frames),
      chunk("00db", frames),
    ),
  );
}
export function buildMov(color = 1) {
  // Two actual PNG frames in a QuickTime video sample table. Tests inspect containers, not browser decoding.
  const pngChunk = (type: string, data: Buffer) => {
    const t = Buffer.from(type);
    return Buffer.concat([
      u32(data.length),
      t,
      data,
      u32(crc32(Buffer.concat([t, data]))),
    ]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(1);
  ihdr.writeUInt32BE(1, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  const png = Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    pngChunk("IHDR", ihdr),
    pngChunk("IDAT", deflateSync(Buffer.from([0, color, 0, 0]))),
    pngChunk("IEND", Buffer.alloc(0)),
  ]);
  const ftyp = box("ftyp", Buffer.from("qt  "), u32(0), Buffer.from("qt  "));
  const mvhd = Buffer.alloc(100);
  mvhd.writeUInt32BE(1000, 12);
  mvhd.writeUInt32BE(2000, 16);
  mvhd.writeUInt32BE(65536, 20);
  mvhd.writeUInt16BE(256, 24);
  mvhd.writeUInt32BE(65536, 36);
  mvhd.writeUInt32BE(65536, 52);
  mvhd.writeUInt32BE(0x40000000, 68);
  mvhd.writeUInt32BE(2, 96);
  const tkhd = Buffer.alloc(84);
  tkhd[3] = 7;
  tkhd.writeUInt32BE(1, 12);
  tkhd.writeUInt32BE(2000, 20);
  tkhd.writeUInt32BE(65536, 40);
  tkhd.writeUInt32BE(65536, 56);
  tkhd.writeUInt32BE(0x40000000, 72);
  tkhd.writeUInt32BE(65536, 76);
  tkhd.writeUInt32BE(65536, 80);
  const mdhd = Buffer.alloc(24);
  mdhd.writeUInt32BE(1000, 12);
  mdhd.writeUInt32BE(2000, 16);
  const hdlr = Buffer.alloc(25);
  hdlr.write("vide", 8);
  const sample = Buffer.alloc(78);
  sample.writeUInt16BE(1, 6);
  sample.writeUInt16BE(1, 24);
  sample.writeUInt16BE(1, 26);
  sample.writeUInt32BE(0x480000, 28);
  sample.writeUInt32BE(0x480000, 32);
  sample.writeUInt16BE(1, 40);
  sample.writeUInt16BE(24, 74);
  sample.writeInt16BE(-1, 76);
  const stbl = box(
    "stbl",
    box("stsd", u32(0), u32(1), box("png ", sample)),
    box("stts", u32(0), u32(1), u32(2), u32(1000)),
    box("stsc", u32(0), u32(1), u32(1), u32(2), u32(1)),
    box("stsz", u32(0), u32(png.length), u32(2)),
    box("stco", u32(0), u32(1), u32(ftyp.length + 8)),
  );
  const vmhd = Buffer.alloc(12);
  vmhd[3] = 1;
  const dinf = box("dinf", box("dref", u32(0), u32(1), box("url ", u32(1))));
  return Buffer.concat([
    ftyp,
    box("mdat", png, png),
    box(
      "moov",
      box("mvhd", mvhd),
      box(
        "trak",
        box("tkhd", tkhd),
        box(
          "mdia",
          box("mdhd", mdhd),
          box("hdlr", hdlr),
          box("minf", box("vmhd", vmhd), dinf, stbl),
        ),
      ),
    ),
  ]);
}
export function buildMatroska(webm = false, title = "") {
  const element = (id: string, payload: Buffer) => {
    let n = 1;
    while (payload.length >= 2 ** (7 * n) - 1) n++;
    const length = Buffer.alloc(n);
    let value = payload.length;
    for (let i = n - 1; i >= 0; i--) {
      length[i] = value & 255;
      value = Math.floor(value / 256);
    }
    length[0]! |= 1 << (8 - n);
    return Buffer.concat([Buffer.from(id, "hex"), length, payload]);
  };
  const uint = (id: string, n: number) => element(id, Buffer.from([n]));
  const duration = Buffer.alloc(8);
  duration.writeDoubleBE(2000);
  const ebml = element(
    "1a45dfa3",
    Buffer.concat([
      uint("4286", 1),
      uint("42f7", 1),
      uint("42f2", 4),
      uint("42f3", 8),
      element("4282", Buffer.from(webm ? "webm" : "matroska")),
      uint("4287", 2),
      uint("4285", 2),
    ]),
  );
  const info = element(
    "1549a966",
    Buffer.concat([
      element("2ad7b1", Buffer.from([15, 66, 64])),
      element("4489", duration),
      ...(title ? [element("7ba9", Buffer.from(title))] : []),
      element("4d80", Buffer.from("Feylore fixture")),
      element("5741", Buffer.from("Feylore fixture")),
    ]),
  );
  const tracks = element(
    "1654ae6b",
    element(
      "ae",
      Buffer.concat([
        uint("d7", 1),
        uint("73c5", 1),
        uint("83", 1),
        element("86", Buffer.from("V_VP8")),
        element("e0", Buffer.concat([uint("b0", 1), uint("ba", 1)])),
      ]),
    ),
  );
  const frame = Buffer.from(
    "UklGRiIAAABXRUJQVlA4IBYAAAAwAQCdASoBAAEADsD+JaQAA3AAAAAA",
    "base64",
  ).subarray(20);
  const cluster = element(
    "1f43b675",
    Buffer.concat([
      uint("e7", 0),
      element("a3", Buffer.concat([Buffer.from([129, 0, 0, 128]), frame])),
    ]),
  );
  return Buffer.concat([
    ebml,
    element("18538067", Buffer.concat([info, tracks, cluster])),
  ]);
}
