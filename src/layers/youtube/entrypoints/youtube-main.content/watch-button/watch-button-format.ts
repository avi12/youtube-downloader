import type { ButtonViewState } from "./watch-button-types";
import { ProgressType } from "@/types";

export type { ButtonViewState } from "./watch-button-types";

function labelOf(text: string) {
  return {
    title: text,
    accessibilityText: text
  };
}

export function buildDownloadTitle(state: ButtonViewState) {
  const {
    isDone, isDownloading, isError, isUnavailable, isInterrupted, isDownloadable, downloadProgress, progressType
  } = state;
  if (!isDownloadable) {
    return labelOf("Not downloadable");
  }

  if (isUnavailable) {
    return {
      title: "Unavailable",
      accessibilityText: "Video unavailable - may have been removed"
    };
  }

  if (isDone) {
    return labelOf("Download again");
  }

  const isProcessing = isDownloading && progressType === ProgressType.FFmpeg;
  if (isProcessing) {
    return {
      title: downloadProgress,
      accessibilityText: `${downloadProgress} processed - click to cancel`
    };
  }

  if (isDownloading) {
    return {
      title: downloadProgress,
      accessibilityText: `Stop download - ${downloadProgress} downloaded`
    };
  }

  if (isInterrupted) {
    return {
      title: downloadProgress,
      accessibilityText: `Stop - paused at ${downloadProgress}`
    };
  }

  if (isError) {
    return {
      title: "Retry",
      accessibilityText: "Retry download"
    };
  }

  return labelOf("Download");
}

export function buildDownloadTooltip(state: ButtonViewState) {
  const {
    isDone, isDownloading, isError, isUnavailable, isInterrupted, isDownloadable, isProgressNonZero,
    downloadProgress, progressType, filename, quality
  } = state;
  if (!isDownloadable) {
    return "";
  }

  const base = quality ? `${filename} - ${quality}` : filename;
  if (isUnavailable) {
    return `${base} - unavailable, may have been removed`;
  }

  if (isDone) {
    return base;
  }

  if (isError) {
    return `${base} - retry`;
  }

  if (isInterrupted) {
    const hasInterruptedProgress = downloadProgress !== "0%";
    return hasInterruptedProgress ? `${base} - paused at ${downloadProgress}` : base;
  }

  if (!isDownloading) {
    return base;
  }

  if (progressType === ProgressType.FFmpeg) {
    return `${base} - ${downloadProgress} (processing), click to cancel`;
  }

  return isProgressNonZero ? `${base} - ${downloadProgress} downloaded` : `${base} - preparing`;
}
