import {
  videoClientCapabilitiesSchema,
  type VideoClientCapabilities,
  type VideoPlaybackMethod,
  type VideoQualityPreset,
  type VideoTechnicalProfile,
  type VideoTranscodeSettings,
} from "../../../shared/video.js";

const QUALITY_MAX_HEIGHT: Record<VideoQualityPreset, number | null> = {
  original: null,
  "1080p": 1080,
  "720p": 720,
  "480p": 480,
};

export interface NegotiationResult {
  method: VideoPlaybackMethod;
  reason: string;
  selectedAudioIndex: number | null;
  selectedSubtitleIndex: number | null;
  warnings: string[];
}

/**
 * Pure playback negotiation engine:
 * direct play -> remux (copy video+audio) -> audio-transcode (copy video, transcode audio)
 * -> full video transcode -> unsupported (if ffmpeg unavailable or transcoding disabled).
 */
export function negotiateVideoPlayback(input: {
  profile: VideoTechnicalProfile;
  capabilities?: Partial<VideoClientCapabilities>;
  quality: VideoQualityPreset;
  audioStreamIndex?: number;
  subtitleStreamIndex?: number | null;
  ffmpegAvailable: boolean;
  settings: VideoTranscodeSettings;
}): NegotiationResult {
  const caps = videoClientCapabilitiesSchema.parse(input.capabilities ?? {});
  const { profile, quality, ffmpegAvailable, settings } = input;
  const warnings: string[] = [];

  const primaryVideo =
    profile.videoStreams.find((v) => v.isDefault) ?? profile.videoStreams[0];
  const selectedAudio =
    (input.audioStreamIndex !== undefined
      ? profile.audioStreams.find((a) => a.index === input.audioStreamIndex)
      : undefined) ??
    profile.audioStreams.find((a) => a.isDefault) ??
    profile.audioStreams[0];
  const selectedSub =
    input.subtitleStreamIndex != null
      ? profile.subtitleStreams.find(
          (s) => s.index === input.subtitleStreamIndex,
        )
      : undefined;

  if (selectedSub && !selectedSub.isTextBased) {
    warnings.push(
      `Subtitle track (${selectedSub.codec}) is image-based; WebVTT text extraction is unavailable.`,
    );
  }

  const containerSupported = caps.containers.includes(
    profile.container.toLowerCase(),
  );

  // Header-only fallback (when ffprobe was not available): allow direct play for browser containers
  if (profile.probedBy === "header" && !primaryVideo) {
    if (containerSupported) {
      return {
        method: "direct",
        reason:
          "Direct play (browser-compatible container; detailed stream probe unavailable)",
        selectedAudioIndex: null,
        selectedSubtitleIndex: null,
        warnings,
      };
    }
    if (!ffmpegAvailable || !settings.enabled) {
      return {
        method: "unsupported",
        reason: `Container "${profile.container}" is not natively playable and server transcoding is unavailable`,
        selectedAudioIndex: null,
        selectedSubtitleIndex: null,
        warnings,
      };
    }
    return {
      method: "transcode",
      reason: `Container "${profile.container}" requires server-side HLS transcoding`,
      selectedAudioIndex: null,
      selectedSubtitleIndex: null,
      warnings,
    };
  }

  const videoCodecSupported = primaryVideo
    ? caps.videoCodecs.includes(primaryVideo.codec.toLowerCase())
    : true;
  const audioCodecSupported = selectedAudio
    ? caps.audioCodecs.includes(selectedAudio.codec.toLowerCase())
    : true;

  const targetHeight = QUALITY_MAX_HEIGHT[quality];
  const needsDownscale =
    targetHeight !== null &&
    primaryVideo?.height != null &&
    primaryVideo.height > targetHeight;
  const exceedsClientHeight =
    caps.maxHeight !== undefined &&
    primaryVideo?.height != null &&
    primaryVideo.height > caps.maxHeight;
  const needsHdrToneMap =
    profile.hasHdr && !caps.supportsHdr && settings.toneMapHdr;
  const needsAudioSwitch =
    input.audioStreamIndex !== undefined &&
    profile.audioStreams.length > 1 &&
    selectedAudio &&
    !selectedAudio.isDefault;

  // 1. Direct Play (cheapest — zero server CPU)
  if (
    caps.preferDirectPlay &&
    containerSupported &&
    videoCodecSupported &&
    audioCodecSupported &&
    !needsDownscale &&
    !exceedsClientHeight &&
    !needsHdrToneMap &&
    !needsAudioSwitch
  ) {
    return {
      method: "direct",
      reason:
        "Container, video, and audio codecs are natively supported by this browser",
      selectedAudioIndex: selectedAudio?.index ?? null,
      selectedSubtitleIndex: selectedSub?.index ?? null,
      warnings,
    };
  }

  // Server-side assistance required beyond direct play
  if (!ffmpegAvailable || !settings.enabled) {
    const missingReason = !ffmpegAvailable
      ? "FFmpeg is not installed on the server"
      : "Server-side video transcoding is disabled in administration settings";
    // If container is playable and only HDR or quality cap differed, gracefully fall back to direct play with a warning
    if (containerSupported && videoCodecSupported && audioCodecSupported) {
      warnings.push(`${missingReason}; falling back to original direct play.`);
      return {
        method: "direct",
        reason: `Direct play fallback (${missingReason})`,
        selectedAudioIndex: selectedAudio?.index ?? null,
        selectedSubtitleIndex: selectedSub?.index ?? null,
        warnings,
      };
    }
    return {
      method: "unsupported",
      reason: `Cannot play ${profile.container}/${primaryVideo?.codec ?? "unknown"}/${selectedAudio?.codec ?? "none"} directly (${missingReason})`,
      selectedAudioIndex: selectedAudio?.index ?? null,
      selectedSubtitleIndex: selectedSub?.index ?? null,
      warnings,
    };
  }

  // 2. Remux (copy video + copy audio into HLS)
  if (
    videoCodecSupported &&
    audioCodecSupported &&
    !needsDownscale &&
    !exceedsClientHeight &&
    !needsHdrToneMap
  ) {
    return {
      method: "remux",
      reason: needsAudioSwitch
        ? "Remuxing to select alternate audio track without re-encoding"
        : `Remuxing "${profile.container}" container to HLS without re-encoding video or audio`,
      selectedAudioIndex: selectedAudio?.index ?? null,
      selectedSubtitleIndex: selectedSub?.index ?? null,
      warnings,
    };
  }

  // 3. Audio-only transcode (copy video, transcode audio to AAC)
  if (
    videoCodecSupported &&
    !audioCodecSupported &&
    !needsDownscale &&
    !exceedsClientHeight &&
    !needsHdrToneMap
  ) {
    return {
      method: "audio-transcode",
      reason: `Copying ${primaryVideo?.codec ?? "video"} stream and transcoding ${selectedAudio?.codec ?? "audio"} to AAC`,
      selectedAudioIndex: selectedAudio?.index ?? null,
      selectedSubtitleIndex: selectedSub?.index ?? null,
      warnings,
    };
  }

  // 4. Full video transcode (H.264 + AAC HLS)
  const reasons: string[] = [];
  if (!videoCodecSupported) {
    reasons.push(
      `unsupported video codec (${primaryVideo?.codec ?? "unknown"})`,
    );
  }
  if (!audioCodecSupported) {
    reasons.push(
      `unsupported audio codec (${selectedAudio?.codec ?? "unknown"})`,
    );
  }
  if (needsDownscale) {
    reasons.push(`quality cap (${quality})`);
  }
  if (exceedsClientHeight) {
    reasons.push(`client max height (${caps.maxHeight}p)`);
  }
  if (needsHdrToneMap) {
    reasons.push(`HDR (${profile.hdrFormat}) tone-mapping`);
  }

  return {
    method: "transcode",
    reason: `Transcoding to H.264/AAC HLS: ${reasons.join(", ")}`,
    selectedAudioIndex: selectedAudio?.index ?? null,
    selectedSubtitleIndex: selectedSub?.index ?? null,
    warnings,
  };
}
