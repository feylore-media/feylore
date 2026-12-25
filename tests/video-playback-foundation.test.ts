import { describe, it, expect } from "vitest";
import { mkdtemp, writeFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {
  normalizeFfprobeOutput,
  probeVideoFile,
} from "../src/server/modules/video/probe.js";
import { negotiateVideoPlayback } from "../src/server/modules/video/compatibility.js";
import { buildFfmpegHlsArgs } from "../src/server/modules/video/transcode.js";
import {
  DEFAULT_VIDEO_TRANSCODE_SETTINGS,
  type VideoClientCapabilities,
  type VideoTechnicalProfile,
} from "../src/shared/video.js";

const CHROME_CLIENT: VideoClientCapabilities = {
  containers: ["mp4", "webm"],
  videoCodecs: ["h264", "vp9", "av1"],
  audioCodecs: ["aac", "opus", "mp3"],
  supportsHls: true,
  supportsHdr: false,
  preferDirectPlay: true,
  maxHeight: 1080,
};

describe("Video probe normalization", () => {
  it("normalizes ffprobe JSON including HDR, multi-audio, subtitles and chapters", () => {
    const profile = normalizeFfprobeOutput(
      {
        format: {
          format_name: "matroska,webm",
          duration: "5420.6",
          bit_rate: "12000000",
          size: "8130000000",
        },
        streams: [
          {
            index: 0,
            codec_type: "video",
            codec_name: "hevc",
            profile: "Main 10",
            width: 3840,
            height: 2160,
            r_frame_rate: "24000/1001",
            bit_rate: "11000000",
            pix_fmt: "yuv420p10le",
            color_transfer: "smpte2084",
            color_primaries: "bt2020",
            disposition: { default: 1 },
          },
          {
            index: 1,
            codec_type: "audio",
            codec_name: "dts",
            channels: 6,
            channel_layout: "5.1",
            sample_rate: "48000",
            tags: { language: "eng", title: "English 5.1" },
            disposition: { default: 1 },
          },
          {
            index: 2,
            codec_type: "audio",
            codec_name: "aac",
            channels: 2,
            tags: { language: "jpn", title: "Japanese Stereo" },
            disposition: { default: 0 },
          },
          {
            index: 3,
            codec_type: "subtitle",
            codec_name: "subrip",
            tags: { language: "eng", title: "English" },
            disposition: { default: 1, forced: 0 },
          },
          {
            index: 4,
            codec_type: "subtitle",
            codec_name: "hdmv_pgs_subtitle",
            tags: { language: "eng", title: "English PGS" },
            disposition: { default: 0, forced: 1 },
          },
        ],
        chapters: [
          {
            id: 1,
            start_time: "0.0",
            end_time: "320.5",
            tags: { title: "Opening" },
          },
        ],
      },
      "/media/movie.mkv",
      8130000000,
    );

    expect(profile.container).toBe("mkv");
    expect(profile.videoStreams[0]?.codec).toBe("hevc");
    expect(profile.videoStreams[0]?.width).toBe(3840);
    expect(profile.videoStreams[0]?.height).toBe(2160);
    expect(profile.videoStreams[0]?.bitDepth).toBe(10);
    expect(profile.hasHdr).toBe(true);
    expect(profile.hdrFormat).toBe("hdr10");
    expect(profile.durationSeconds).toBe(5421);
    expect(profile.audioStreams).toHaveLength(2);
    expect(profile.audioStreams[0]?.codec).toBe("dts");
    expect(profile.audioStreams[0]?.language).toBe("eng");
    expect(profile.subtitleStreams).toHaveLength(2);
    expect(profile.subtitleStreams[0]?.isTextBased).toBe(true);
    expect(profile.subtitleStreams[1]?.isTextBased).toBe(false);
    expect(profile.subtitleStreams[1]?.isForced).toBe(true);
    expect(profile.chapters).toEqual([
      { id: 1, title: "Opening", startSeconds: 0, endSeconds: 320.5 },
    ]);
  });

  it("falls back to bounded header inspection without loading whole files", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "feylore-video-probe-"));
    try {
      const mp4Path = path.join(dir, "sample.mp4");
      const ftyp = Buffer.from([
        0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d,
        0x00, 0x00, 0x02, 0x00, 0x69, 0x73, 0x6f, 0x6d, 0x6d, 0x70, 0x34, 0x31,
      ]);
      await writeFile(mp4Path, ftyp);

      const profile = await probeVideoFile(mp4Path);
      expect(profile.container).toBe("mp4");
      expect(profile.sizeBytes).toBe(ftyp.length);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});

describe("Video playback compatibility negotiation", () => {
  const baseProfile: VideoTechnicalProfile = {
    container: "mp4",
    durationSeconds: 3600,
    bitrateBps: 4_000_000,
    sizeBytes: 1_800_000_000,
    hasHdr: false,
    hdrFormat: "none",
    probedBy: "ffprobe",
    probedAt: new Date().toISOString(),
    videoStreams: [
      {
        index: 0,
        codec: "h264",
        profile: "High",
        width: 1920,
        height: 1080,
        fps: 24,
        bitrateBps: 3_800_000,
        pixelFormat: "yuv420p",
        colorTransfer: null,
        colorPrimaries: null,
        hdrFormat: "none",
        bitDepth: 8,
        isDefault: true,
      },
    ],
    audioStreams: [
      {
        index: 1,
        codec: "aac",
        channels: 2,
        channelLayout: "stereo",
        sampleRateHz: 48000,
        bitrateBps: 192000,
        language: "eng",
        title: "English",
        isDefault: true,
      },
    ],
    subtitleStreams: [],
    chapters: [],
  };

  it("selects direct play when container, video, and audio are compatible", () => {
    const decision = negotiateVideoPlayback({
      profile: baseProfile,
      capabilities: CHROME_CLIENT,
      quality: "original",
      ffmpegAvailable: true,
      settings: DEFAULT_VIDEO_TRANSCODE_SETTINGS,
    });
    expect(decision.method).toBe("direct");
  });

  it("selects remux for MKV with compatible H.264 + AAC", () => {
    const decision = negotiateVideoPlayback({
      profile: { ...baseProfile, container: "mkv" },
      capabilities: CHROME_CLIENT,
      quality: "original",
      ffmpegAvailable: true,
      settings: DEFAULT_VIDEO_TRANSCODE_SETTINGS,
    });
    expect(decision.method).toBe("remux");
    expect(decision.reason.toLowerCase()).toContain("mkv");
  });

  it("selects audio-transcode for compatible H.264 with incompatible DTS audio", () => {
    const decision = negotiateVideoPlayback({
      profile: {
        ...baseProfile,
        container: "mkv",
        audioStreams: [
          {
            ...baseProfile.audioStreams[0]!,
            codec: "dts",
            channels: 6,
          },
        ],
      },
      capabilities: CHROME_CLIENT,
      quality: "original",
      ffmpegAvailable: true,
      settings: DEFAULT_VIDEO_TRANSCODE_SETTINGS,
    });
    expect(decision.method).toBe("audio-transcode");
  });

  it("selects full transcode for HEVC 4K HDR on SDR 1080p client", () => {
    const decision = negotiateVideoPlayback({
      profile: {
        ...baseProfile,
        container: "mkv",
        hasHdr: true,
        hdrFormat: "hdr10",
        videoStreams: [
          {
            ...baseProfile.videoStreams[0]!,
            codec: "hevc",
            width: 3840,
            height: 2160,
            hdrFormat: "hdr10",
          },
        ],
      },
      capabilities: CHROME_CLIENT,
      quality: "1080p",
      ffmpegAvailable: true,
      settings: DEFAULT_VIDEO_TRANSCODE_SETTINGS,
    });
    expect(decision.method).toBe("transcode");
  });

  it("returns unsupported gracefully when FFmpeg is absent and direct play is not possible", () => {
    const decision = negotiateVideoPlayback({
      profile: {
        ...baseProfile,
        container: "mkv",
        videoStreams: [
          { ...baseProfile.videoStreams[0]!, codec: "hevc" },
        ],
      },
      capabilities: CHROME_CLIENT,
      quality: "original",
      ffmpegAvailable: false,
      settings: DEFAULT_VIDEO_TRANSCODE_SETTINGS,
    });
    expect(decision.method).toBe("unsupported");
  });

  it("builds valid FFmpeg HLS arguments for remux, audio-transcode, and full transcode", () => {
    const remuxArgs = buildFfmpegHlsArgs({
      fullPath: "/media/movie.mkv",
      outDir: "/tmp/session-1",
      method: "remux",
      quality: "original",
      hwAccel: "none",
      audioStreamIndex: 1,
      startSeconds: 0,
      toneMapHdr: false,
      hasHdr: false,
    });
    expect(remuxArgs).toContain("-c:v");
    expect(remuxArgs).toContain("copy");
    expect(remuxArgs).toContain("-c:a");
    expect(remuxArgs).toContain("hls");

    const transcodeArgs = buildFfmpegHlsArgs({
      fullPath: "/media/movie.mkv",
      outDir: "/tmp/session-2",
      method: "transcode",
      quality: "720p",
      hwAccel: "none",
      audioStreamIndex: 1,
      startSeconds: 120,
      toneMapHdr: true,
      hasHdr: true,
    });
    expect(transcodeArgs).toContain("-ss");
    expect(transcodeArgs).toContain("120");
    expect(transcodeArgs).toContain("libx264");
    expect(transcodeArgs).toContain("aac");
  });
});
