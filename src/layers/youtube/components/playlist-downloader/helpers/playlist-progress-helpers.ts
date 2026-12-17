import type { DownloadProgressState } from "@/lib/ui/synced-stores.svelte";
import { calculateWeightedProgress } from "@/lib/youtube/video-helpers";
import { ZIP_PROGRESS_KEY_PREFIX } from "@/lib/storage/storage";
import { type DownloadRequest, type Prettify, ProgressType, type VideoData } from "@/types";

const FULL_PROGRESS_PERCENT = 100;

type GetProgressEntry = (videoId: string) => DownloadProgressState | undefined;

function weightedProgressOf(entry: DownloadProgressState) {
  return calculateWeightedProgress({
    isDownloading: entry.isDownloading,
    progress: entry.progress,
    progressType: entry.progressType
  });
}

type BatchSumParams = Prettify<{
  activeDownloadRequests: DownloadRequest[];
  getProgressEntry: GetProgressEntry;
  currentZipBundleId: string | null;
}>;

function sumBatchProgress({
  activeDownloadRequests,
  getProgressEntry,
  currentZipBundleId
}: BatchSumParams) {
  let sum = 0;
  for (const request of activeDownloadRequests) {
    const entry = getProgressEntry(request.videoId);
    sum += entry?.isDownloading ? weightedProgressOf(entry) : FULL_PROGRESS_PERCENT;
  }

  if (currentZipBundleId) {
    const zipEntry = getProgressEntry(`${ZIP_PROGRESS_KEY_PREFIX}${currentZipBundleId}`);
    sum += zipEntry?.isDone ? FULL_PROGRESS_PERCENT : 0;
  }

  return sum;
}

type CalculateBatchProgressParams = Prettify<
  BatchSumParams & {
    isDownloading: boolean;
    totalCount: number;
    activeIndividualDownloadCount: number;
    videoDataMapKeys: Iterable<string>;
    completedBatchProgress: number;
  }
>;

export function calculateBatchProgress({
  isDownloading,
  activeDownloadRequests,
  getProgressEntry,
  totalCount,
  currentZipBundleId,
  activeIndividualDownloadCount,
  videoDataMapKeys,
  completedBatchProgress
}: CalculateBatchProgressParams) {
  const isActiveBatch = isDownloading && totalCount > 0;
  if (isActiveBatch) {
    const sum = sumBatchProgress({
      activeDownloadRequests,
      getProgressEntry,
      currentZipBundleId
    });
    return sum / (currentZipBundleId ? totalCount + 1 : totalCount);
  }

  const isIndividualDownloadsActive = activeIndividualDownloadCount > 0;
  if (isIndividualDownloadsActive) {
    let sum = 0;
    for (const videoId of videoDataMapKeys) {
      const entry = getProgressEntry(videoId);
      if (entry?.isDownloading) {
        sum += weightedProgressOf(entry);
      }
    }
    return sum / activeIndividualDownloadCount;
  }

  return completedBatchProgress;
}

type ResolveCurrentPhaseLabelParams = Prettify<{
  isDownloading: boolean;
  currentZipBundleId: string | null;
  downloadedCount: number;
  totalCount: number;
  activeDownloadVideoId: string | null;
  activeDownloadRequests: DownloadRequest[];
  getProgressEntry: GetProgressEntry;
  getVideoData: (videoId: string) => VideoData | undefined;
}>;

export function resolveCurrentPhaseLabel({
  isDownloading,
  currentZipBundleId,
  downloadedCount,
  totalCount,
  activeDownloadVideoId,
  activeDownloadRequests,
  getProgressEntry,
  getVideoData
}: ResolveCurrentPhaseLabelParams) {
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
  const iVideo =
    activeDownloadRequests.findIndex((request) => request.videoId === activeDownloadVideoId) + 1;
  const videoLabel = data?.title ?? `Video ${iVideo}`;

  return entry?.progressType === ProgressType.FFmpeg
    ? `Processing ${videoLabel}`
    : `Downloading ${videoLabel}`;
}
