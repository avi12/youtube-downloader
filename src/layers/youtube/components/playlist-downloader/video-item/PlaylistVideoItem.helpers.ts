import { CONTENT_OPTIONS, type DownloadProgressState } from "@/lib/ui/synced-stores.svelte";
import { resolveOutputExtensionForFormats } from "@/lib/youtube/align-formats-to-container";
import { resolveAutoContainer } from "@/lib/youtube/auto-container";
import { formatVideoQualityLabel } from "@/lib/youtube/video-helpers";
import { type Prettify, ProgressType, type VideoData } from "@/types";

function buildFormatSummary(videoData: VideoData) {
  const [primaryVideoFormat] = videoData.videoFormats;
  const [primaryAudioFormat] = videoData.audioFormats;
  const resolvedContainerExtension = resolveAutoContainer({
    extension: CONTENT_OPTIONS.ext.video,
    videoData,
    sourceMimeType: primaryVideoFormat?.mimeType ?? "",
    codecPreferences: CONTENT_OPTIONS
  });
  const isBothFormatsPresent = !!primaryVideoFormat && !!primaryAudioFormat;
  const containerExtension = isBothFormatsPresent
    ? resolveOutputExtensionForFormats({
        videoData,
        videoFormat: primaryVideoFormat,
        audioFormat: primaryAudioFormat,
        userExtension: resolvedContainerExtension,
        codecPreferences: CONTENT_OPTIONS
      })
    : resolvedContainerExtension;
  const qualityLabel = primaryVideoFormat ? formatVideoQualityLabel(primaryVideoFormat) : "";
  if (!qualityLabel) {
    return `${videoData.title}.${containerExtension}`;
  }

  return `${videoData.title}.${containerExtension} - ${qualityLabel}`;
}

type ButtonTooltipParams = Prettify<{
  isLocallyDone: boolean;
  isDone: boolean;
  isDownloadFailed: boolean;
  isDownloading: boolean;
  isUnavailable?: boolean;
  isInBatch: boolean;
  downloadState: DownloadProgressState;
  displayProgress: number;
  buttonLabel: string;
  videoData: VideoData | null;
}>;

export function buildButtonTooltip({
  isLocallyDone,
  isDone,
  isDownloadFailed,
  isDownloading,
  isUnavailable = false,
  isInBatch,
  downloadState,
  displayProgress,
  buttonLabel,
  videoData
}: ButtonTooltipParams) {
  if (isUnavailable) {
    return "Video unavailable";
  }

  if (isLocallyDone || isDone) {
    return isInBatch ? "Download completed" : "Download again";
  }

  if (isDownloadFailed) {
    return "Download failed - click to retry";
  }

  if (isDownloading) {
    const isFfmpegPhase = downloadState.progressType === ProgressType.FFmpeg;
    const isProgressUnknown = downloadState.progress <= 0 && !isFfmpegPhase;
    if (isProgressUnknown) {
      return buttonLabel;
    }

    return `${Math.round(displayProgress)}% - ${isFfmpegPhase ? "Processing" : "Downloading"}`;
  }

  if (!videoData?.isDownloadable) {
    return buttonLabel;
  }

  return buildFormatSummary(videoData);
}
