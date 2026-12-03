/** Deterministic MPEG-1 Layer III silent frames and ID3v2.3 bibliographic tags. */
export function buildTaggedMp3(
  title: string,
  options: {
    album?: string;
    artist?: string;
    disc?: number;
    track?: number;
  } = {},
) {
  const frame = (id: string, value: string) => {
    const payload = Buffer.concat([
      Buffer.from([0]),
      Buffer.from(value, "latin1"),
    ]);
    const header = Buffer.alloc(10);
    header.write(id);
    header.writeUInt32BE(payload.length, 4);
    return Buffer.concat([header, payload]);
  };
  const tags = Buffer.concat([
    frame("TIT2", title),
    frame("TPE1", options.artist ?? "Fixture Author"),
    frame("TCOM", "Fixture Narrator"),
    ...(options.album ? [frame("TALB", options.album)] : []),
    ...(options.disc ? [frame("TPOS", String(options.disc))] : []),
    ...(options.track ? [frame("TRCK", String(options.track))] : []),
  ]);
  const header = Buffer.from([73, 68, 51, 3, 0, 0, 0, 0, 0, 0]);
  let size = tags.length;
  for (let i = 9; i >= 6; i--) {
    header[i] = size & 127;
    size >>>= 7;
  }
  const audio = Buffer.alloc(417 * 8);
  for (let i = 0; i < 8; i++) audio.set([255, 251, 144, 192], i * 417);
  return Buffer.concat([header, tags, audio]);
}
