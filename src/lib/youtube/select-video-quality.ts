import {
  createVideoFormatPreference,
  listSameQualityFormats,
  resolveVideoFormatVariants,
} from "./align-formats-to-container";
import { resolveAutoContainer } from "./auto-container";
import { filterVideoFormatsByEnhancedBitrate } from "./format-display";
import { pickBestByBitrate } from "./select-audio-format";
import { listChoices } from "@/lib/utils/choices";
import { isDynamicRangePreferred } from "@/lib/utils/container-specs";
import {
  type AdaptiveFormatItem,
  MaxFrameRate,
  type Options,
  type Prettify,
  type VideoData,
  VideoQualityMode,
} from "@/types";

const FRAME_RATE_LIMITS: Record<
  MaxFrameRate,
  Prettify<{
    cap: number;
    label: string;
    description: string;
  }>
> = {
  [MaxFrameRate.Any]: {
    cap: Infinity,
    label: "Any",
    description: "Whatever the video has",
  },
  [MaxFrameRate.Fps60]: {
    cap: 60,
    label: "60 fps",
    description: "Skips higher frame rates",
  },
  [MaxFrameRate.Fps30]: {
    cap: 30,
    label: "30 fps",
    description: "Smaller files, less smooth motion",
  },
};

export const MAX_FRAME_RATE_CHOICES = listChoices({
  values: Object.values(MaxFrameRate),
  texts: FRAME_RATE_LIMITS,
});

type QualityOptions = Pick<
  Options,
  | "videoQualityMode"
  | "videoQuality"
  | "maxFrameRate"
  | "enhancedBitrate"
  | "videoCodec"
  | "audioCodec"
  | "dynamicRange"
>;

type QualityVideoData = Pick<VideoData, "videoFormats" | "videoFormatVariants">;

// The per-resolution list keeps each resolution's best stream, usually its highest frame rate,
// so a cap below it looks through every stream instead; a video with nothing under the cap
// keeps its own frame rates
function listQualityCandidates({
  videoData,
  options,
}: {
  videoData: QualityVideoData;
  options: QualityOptions;
}) {
  const candidates = filterVideoFormatsByEnhancedBitrate({
    formats: videoData.videoFormats,
    isEnhancedBitrate: options.enhancedBitrate,
  });
  const { cap } = FRAME_RATE_LIMITS[options.maxFrameRate];
  const isOverCap = candidates.some((format) => (format.fps ?? 0) > cap);
  if (!isOverCap) {
    return candidates;
  }

  const variants = filterVideoFormatsByEnhancedBitrate({
    formats: resolveVideoFormatVariants(videoData),
    isEnhancedBitrate: options.enhancedBitrate,
  });
  const cappedFormats = variants.filter((format) => (format.fps ?? 0) <= cap);
  return cappedFormats.length ? cappedFormats : candidates;
}

// The per-resolution list keeps the highest bitrate stream, which on an HDR upload is the HDR one
function matchDynamicRange({
  candidate,
  variants,
  options,
}: {
  candidate: AdaptiveFormatItem;
  variants: AdaptiveFormatItem[];
  options: QualityOptions;
}) {
  function isRangePreferred(format: AdaptiveFormatItem) {
    return isDynamicRangePreferred({
      videoMimeType: format.mimeType,
      codecPreferences: options,
    });
  }

  if (isRangePreferred(candidate)) {
    return candidate;
  }

  const sameQualityFormats = listSameQualityFormats({
    formats: variants,
    format: candidate,
  });
  return pickBestByBitrate(sameQualityFormats.filter(isRangePreferred)) ?? candidate;
}

// "Best" stops at the highest quality the container's preferred codec offers, like
// yt-dlp's -f [vcodec^=avc1] for MP4 (H.264 tops out at 1080p); an explicit pick is kept
type SelectVideoFormatForQualityParams = Prettify<{
  videoData: QualityVideoData;
  options: QualityOptions;
  targetExtension: string;
}>;
export function selectVideoFormatForQuality({
  videoData,
  options,
  targetExtension,
}: SelectVideoFormatForQualityParams) {
  const variants = resolveVideoFormatVariants(videoData);
  const candidates = listQualityCandidates({
    videoData,
    options,
  }).map((candidate) =>
    matchDynamicRange({
      candidate,
      variants,
      options,
    }),
  );
  const isBestQualityMode = options.videoQualityMode === VideoQualityMode.Best;
  if (!isBestQualityMode) {
    return (
      candidates.find((format) => format.height === options.videoQuality) ?? candidates[0] ?? null
    );
  }

  const preferredVariants = variants.filter(
    createVideoFormatPreference({
      videoFormatVariants: variants,
      targetExtension,
      codecPreferences: options,
    }).isPreferred,
  );
  function isPreferredQuality(candidate: AdaptiveFormatItem) {
    const { height, fps } = candidate;
    return preferredVariants.some(variant => variant.height === height && variant.fps === fps);
  }

  const bestPreferredFormat = candidates.find(isPreferredQuality);
  return bestPreferredFormat ?? candidates[0] ?? null;
}

type SelectVideoFormatForOptionsParams = Prettify<{
  videoData: QualityVideoData & Pick<VideoData, "audioFormats">;
  options: QualityOptions & Pick<Options, "ext">;
}>;
export function selectVideoFormatForOptions({
  videoData,
  options,
}: SelectVideoFormatForOptionsParams) {
  return selectVideoFormatForQuality({
    videoData,
    options,
    targetExtension: resolveAutoContainer({
      extension: options.ext.video,
      videoData,
      sourceMimeType: videoData.videoFormats[0]?.mimeType ?? "",
      codecPreferences: options,
    }),
  });
}
