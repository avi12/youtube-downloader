import {
  buildBatchDownloadRequests,
  cancelDownloads,
  sendBatchDownloadMessage
} from "./helpers/playlist-batch-ops";
import { ZIP_PROGRESS_KEY_PREFIX } from "@/lib/storage/storage";
import { statusProgressSignal } from "@/lib/ui/synced-stores.svelte";
import type {
  DownloadRequest,
  Options,
  PlaylistDownloadMode,
  PlaylistOutputMode,
  Prettify,
  VideoData
} from "@/types";
import { SvelteSet } from "svelte/reactivity";
import { checkedPlaylistVideos } from "#youtube/lib/ui/playlist-selection.svelte";

const FULL_PROGRESS_PERCENT = 100;
const ZIP_NOT_SAVED_MESSAGE = "Couldn't save the ZIP - check your downloads folder and try again";

export const batchDownloadStatus = $state({
  isRunning: false,
  isZipBatch: false
});
// Which button started the downloads, and so turns into "Stop all"; outlives a panel remount
export const batchStarter = $state({ isSelection: false });
export const batchVideoIds = new SvelteSet<string>();
export const batchCanceledIds = new SvelteSet<string>();

function resetSharedBatchStatus() {
  batchDownloadStatus.isRunning = false;
  batchDownloadStatus.isZipBatch = false;
  batchVideoIds.clear();
  batchCanceledIds.clear();
}

type CreateBatchDownloadStateParams = Prettify<{
  getOutputMode: () => PlaylistOutputMode;
  getDownloadMode: () => PlaylistDownloadMode;
  buildEffectiveOptions: () => Options;
  getEffectiveZipName: () => string;
}>;

export function createBatchDownloadState({
  getOutputMode,
  getDownloadMode,
  buildEffectiveOptions,
  getEffectiveZipName
}: CreateBatchDownloadStateParams) {
  let isDownloading = $state(false);
  let totalCount = $state(0);
  let error = $state("");
  let activeDownloadRequests = $state<DownloadRequest[]>([]);
  let completedBatchProgress = $state(0);
  let currentZipBundleId = $state<string | null>(null);

  const batchDoneIds = new SvelteSet<string>();
  // The background marks every queued video as downloading before any work starts, so a
  // finished entry seen earlier is left over from a previous download and doesn't count
  const batchStartedIds = new SvelteSet<string>();

  function finishBatch(progress: number) {
    completedBatchProgress = progress;
    isDownloading = false;
    resetSharedBatchStatus();
  }

  function isZipPending() {
    if (!currentZipBundleId) {
      return false;
    }

    const zipEntry = statusProgressSignal.value[`${ZIP_PROGRESS_KEY_PREFIX}${currentZipBundleId}`];
    const isZipSettled = zipEntry?.isDone || zipEntry?.isFailed;
    if (!isZipSettled) {
      return true;
    }

    if (zipEntry?.isFailed) {
      error = ZIP_NOT_SAVED_MESSAGE;
    }

    currentZipBundleId = null;
    return false;
  }

  $effect(() => {
    for (const { videoId } of activeDownloadRequests) {
      const isAlreadyDone = batchDoneIds.has(videoId);
      if (isAlreadyDone) {
        continue;
      }

      const entry = statusProgressSignal.value[videoId];
      const isInProgress = !!entry?.isDownloading && !entry.isDone && !entry.isFailed;
      if (isInProgress) {
        batchStartedIds.add(videoId);
        continue;
      }

      const isStarted = batchStartedIds.has(videoId);
      if (isStarted) {
        batchDoneIds.add(videoId);
      }
    }
  });

  const downloadedCount = $derived(
    activeDownloadRequests.filter(request => batchDoneIds.has(request.videoId)).length
  );

  $effect(() => {
    const isBatchIncomplete = !isDownloading || totalCount === 0 || downloadedCount < totalCount;
    if (isBatchIncomplete) {
      return;
    }

    if (isZipPending()) {
      return;
    }

    finishBatch(FULL_PROGRESS_PERCENT);
  });

  async function startDownload(videos: readonly VideoData[]) {
    if (videos.length === 0) {
      return;
    }

    completedBatchProgress = 0;
    error = "";
    isDownloading = true;
    batchDownloadStatus.isRunning = true;
    batchVideoIds.clear();
    batchCanceledIds.clear();
    totalCount = videos.length;
    batchDoneIds.clear();
    batchStartedIds.clear();

    for (const video of videos) {
      batchVideoIds.add(video.videoId);
      checkedPlaylistVideos.add(video.videoId);
    }

    const { playlistId, isZipBundle, zipName, downloadRequests } = buildBatchDownloadRequests({
      videos,
      resolvedOptions: buildEffectiveOptions(),
      getOutputMode,
      getEffectiveZipName
    });
    batchDownloadStatus.isZipBatch = isZipBundle;
    currentZipBundleId = isZipBundle ? playlistId : null;
    activeDownloadRequests = downloadRequests;

    try {
      await sendBatchDownloadMessage({
        downloadRequests,
        zipName,
        isZipBundle,
        getDownloadMode
      });
    } catch {
      error = "Failed to start downloads - please try again";
      isDownloading = false;
    }
  }

  async function cancelDownload(otherVideoIds: string[]) {
    // Queued videos count too, or the ones that haven't started yet stay in the queue
    const unfinishedIds = isDownloading
      ? activeDownloadRequests.map(request => request.videoId).filter(videoId => !batchDoneIds.has(videoId))
      : [];
    await cancelDownloads([...unfinishedIds, ...otherVideoIds.filter(videoId => !unfinishedIds.includes(videoId))]);

    finishBatch(0);
    currentZipBundleId = null;
  }

  return {
    get isDownloading() {
      return isDownloading;
    },
    get totalCount() {
      return totalCount;
    },
    get error() {
      return error;
    },
    get downloadedCount() {
      return downloadedCount;
    },
    get activeDownloadRequests() {
      return activeDownloadRequests;
    },
    get completedBatchProgress() {
      return completedBatchProgress;
    },
    get currentZipBundleId() {
      return currentZipBundleId;
    },
    startDownload,
    cancelDownload
  };
}
