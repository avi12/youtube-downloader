import type { DownloadProgressState } from "@/lib/ui/synced-stores.svelte";
import { calculateWeightedProgress } from "@/lib/youtube/video-helpers";
import { ZIP_PROGRESS_KEY_PREFIX } from "@/lib/storage/storage";
import { type DownloadRequest, ProgressType, type VideoData } from "@/types";

const FULL_PROGRESS_PERCENT = 100;


export function calculateBatchProgress({
  isDownloading,
  activeDownloadRequests,
  getProgressEntry,
  totalCount,
  currentZipBundleId,
  activeIndividualDownloadCount,
  videoDataMapKeys,
  completedBatchProgress
}: {
  isDownloading: boolean;
  activeDownloadRequests: DownloadRequest[];
  getProgressEntry: (videoId: string) => DownloadProgressState | undefined;
  totalCount: number;
  currentZipBundleId: string | null;
  activeIndividualDownloadCount: number;
  videoDataMapKeys: Iterable<string>;
  completedBatchProgress: number;
}) {
  const isActiveBatch = isDownloading && totalCount > 0;
  if (isActiveBatch) {
    let sum = 0;
    for (const request of activeDownloadRequests) {
      const entry = getProgressEntry(request.videoId);
      const isActiveDownload = !!entry && entry.isDownloading;
      if (!isActiveDownload) {
        sum += FULL_PROGRESS_PERCENT;
        continue;
      }

      sum += calculateWeightedProgress({
        isDownloading: entry.isDownloading,
        progress: entry.progress,
        progressType: entry.progressType
      });
    }

    const isZipBundle = currentZipBundleId;
    if (isZipBundle) {
      const zipEntry = getProgressEntry(`${ZIP_PROGRESS_KEY_PREFIX}${currentZipBundleId}`);
      sum += zipEntry?.isDone ? FULL_PROGRESS_PERCENT : 0;
      return sum / (totalCount + 1);
    }

    return sum / totalCount;
  }

  const isIndividualDownloadsActive = activeIndividualDownloadCount > 0;
  if (isIndividualDownloadsActive) {
    let sum = 0;
    for (const videoId of videoDataMapKeys) {
      const entry = getProgressEntry(videoId);
      if (entry?.isDownloading) {
        sum += calculateWeightedProgress({
          isDownloading: entry.isDownloading,
          progress: entry.progress,
          progressType: entry.progressType
        });
      }
    }
    return sum / activeIndividualDownloadCount;
  }

  return completedBatchProgress;
}

export function resolveCurrentPhaseLabel({
  isDownloading,
  currentZipBundleId,
  downloadedCount,
  totalCount,
  activeDownloadVideoId,
  activeDownloadRequests,
  getProgressEntry,
  getVideoData
}: {
  isDownloading: boolean;
  currentZipBundleId: string | null;
  downloadedCount: number;
  totalCount: number;
  activeDownloadVideoId: string | null;
  activeDownloadRequests: DownloadRequest[];
  getProgressEntry: (videoId: string) => DownloadProgressState | undefined;
  getVideoData: (videoId: string) => VideoData | undefined;
}) {
  if (!isDownloading) {
    return "";
  }

  const isZipBuildPhase = currentZipBundleId && downloadedCount >= totalCount;
  if (isZipBuildPhase) {
    return "Building ZIP";
  }

  if (!activeDownloadVideoId) {
    return "";
  }

  const entry = getProgressEntry(activeDownloadVideoId);
  const data = getVideoData(activeDownloadVideoId);
  const iVideo = activeDownloadRequests.findIndex(request => request.videoId === activeDownloadVideoId) + 1;
  const videoLabel = data?.title ?? `Video ${iVideo}`;

  return entry?.progressType === ProgressType.FFmpeg
    ? `Processing ${videoLabel}`
    : `Downloading ${videoLabel}`;
}
