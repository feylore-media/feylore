/** Deterministic MPEG-1 Layer III silent frames and ID3v2.3 bibliographic tags. */
export function buildTaggedMp3(
  title: string,
  options: {
    album?: string;
    artist?: string;
    disc?: number;
    track?: number;
    albumArtist?: string;
    musicbrainzReleaseId?: string;
    musicbrainzRecordingId?: string;
    year?: number;
    cover?: Buffer;
    chapters?: { title: string; startSeconds: number; endSeconds: number }[];
  } = {},
) {
  const binaryFrame = (id: string, payload: Buffer) => {
    const header = Buffer.alloc(10);
    header.write(id);
    header.writeUInt32BE(payload.length, 4);
    return Buffer.concat([header, payload]);
  };
  const frame = (id: string, value: string) => {
    const payload = Buffer.concat([
      Buffer.from([0]),
      Buffer.from(value, "latin1"),
    ]);
    return binaryFrame(id, payload);
  };
  const tags = Buffer.concat([
    frame("TIT2", title),
    frame("TPE1", options.artist ?? "Fixture Author"),
    frame("TCOM", "Fixture Narrator"),
    ...(options.album ? [frame("TALB", options.album)] : []),
    ...(options.disc ? [frame("TPOS", String(options.disc))] : []),
    ...(options.track ? [frame("TRCK", String(options.track))] : []),
    ...(options.albumArtist ? [frame("TPE2", options.albumArtist)] : []),
    ...(options.musicbrainzReleaseId
      ? [
          frame(
            "TXXX",
            `MusicBrainz Album Id\u0000${options.musicbrainzReleaseId}`,
          ),
        ]
      : []),
    ...(options.musicbrainzRecordingId
      ? [
          frame(
            "TXXX",
            `MusicBrainz Release Track Id\u0000${options.musicbrainzRecordingId}`,
          ),
        ]
      : []),
    ...(options.year ? [frame("TYER", String(options.year))] : []),
    ...(options.cover
      ? [
          binaryFrame(
            "APIC",
            Buffer.concat([
              Buffer.from([0]),
              Buffer.from("image/png\0"),
              Buffer.from([3, 0]),
              options.cover,
            ]),
          ),
        ]
      : []),
    ...(options.chapters ?? []).map((chapter, index) => {
      const time = Buffer.alloc(16);
      time.writeUInt32BE(Math.round(chapter.startSeconds * 1000), 0);
      time.writeUInt32BE(Math.round(chapter.endSeconds * 1000), 4);
      time.writeUInt32BE(0xffffffff, 8);
      time.writeUInt32BE(0xffffffff, 12);
      return binaryFrame(
        "CHAP",
        Buffer.concat([
          Buffer.from(`chapter-${index}\0`),
          time,
          frame("TIT2", chapter.title),
        ]),
      );
    }),
    ...(options.chapters?.length
      ? [
          binaryFrame(
            "CTOC",
            Buffer.concat([
              Buffer.from("toc\0"),
              Buffer.from([3, options.chapters.length]),
              ...options.chapters.map((_, i) => Buffer.from(`chapter-${i}\0`)),
            ]),
          ),
        ]
      : []),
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
