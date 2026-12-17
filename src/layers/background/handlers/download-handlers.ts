import {
  cancelBackgroundDownload,
  clearInFlightDownload,
  dropPendingRetry,
  handleTerminalFailure,
  handleUnavailableVideo,
  reportDownloadFailed,
  startBackgroundDownload
} from "@/layers/background/download/background-downloader";
import { tryDirectUrlDownload } from "@/layers/background/download/direct-url-download";
import {
  downloadViaWatchPage,
  initIframeReadyListener,
  registerPopupDownloadHandler
} from "@/layers/background/download/iframe-downloader";
import { clearIframeAutoRetry } from "@/layers/background/download/iframe-auto-retries";
import { handleIframeFallback } from "@/layers/background/download/iframe-fallback";
import { enqueueToPopupList, removeFromPopupList } from "@/layers/background/queue/popup-list";
import { signalVideoComplete, touchVideoActivity, VideoPhase } from "@/layers/background/queue/sequential-queue";
import { cancelDownloads, getTabIdsForVideo, trackVideoForTab } from "@/layers/background/queue/tab-tracker";
import { notifyWatchTabsOnComplete, trackDownloadCompleteOnce } from "@/layers/background/recent/recent-downloads";
import type { NotifyWatchTabsParams } from "@/layers/background/recent/recent-downloads";
import { addMuxCancelledVideoIds, markVideosCancelled } from "./pipeline-handlers";
import { clearCancelledVideo, isVideoCancelled } from "./pipeline-state";
import {
  abortCurrentSequence,
  clearCurrentSequenceTabId,
  getCurrentSequenceTabId,
  registerPlaylistDownloadHandler
} from "./playlist-download-handler";
import { registerProxyFetchHandler } from "./proxy-fetch-handler";
import { MessageType, onMessage, sendMessage, sendMessageToTab } from "@/lib/messaging/messaging";
import { OffscreenMessageType, sendToOffscreen } from "@/lib/messaging/offscreen-messaging";
import { mutateStorageItem, statusProgressItem } from "@/lib/storage/storage";
import { createLogger, LogScope } from "@/lib/utils/logger";
import { resolveQualityLabel } from "@/lib/youtube/audio-format-helpers";
import { ProgressType } from "@/types";
import type { Prettify, VideoTabParams } from "@/types";

const log = createLogger(LogScope.Background);

// These routes report the video done as soon as the browser takes the file, so the playlist moves on
// while a long file still writes. If the browser then gives up writing it, the video flips to failed
function followSavedFile({ downloadId, videoId, filename, tabId }: Prettify<NotifyWatchTabsParams & VideoTabParams>) {
  trackDownloadCompleteOnce(downloadId);
  notifyWatchTabsOnComplete({
    downloadId,
    videoId,
    filename
  }).then(async isSaved => {
    if (!isSaved) {
      await reportDownloadFailed({
        videoId,
        tabId
      });
    }
  }).catch(() => {});
}

export function registerDownloadHandlers() {
  initIframeReadyListener();
  registerPopupDownloadHandler();
  registerProxyFetchHandler();
  registerPlaylistDownloadHandler();

  onMessage(MessageType.DownloadViaWatchPage, ({ data, sender }) => {
    const originTabId = sender.tab?.id;
    if (!originTabId) {
      return;
    }

    const sourceUrl = data.sourceUrl ?? sender.tab?.url;
    downloadViaWatchPage({
      data: sourceUrl ? {
        ...data,
        sourceUrl
      } : data,
      tabId: originTabId
    }).catch(() => {});
  });

  onMessage(MessageType.Keepalive, () => {});

  onMessage(MessageType.CancelDownload, async ({ data }) => {
    abortCurrentSequence();
    markVideosCancelled(data.videoIds);
    addMuxCancelledVideoIds(data.videoIds);

    const progressRemoval = {
      progress: 0,
      progressType: ProgressType.Video,
      isRemoved: true,
      isCancelled: true
    } as const;

    sendToOffscreen({
      type: OffscreenMessageType.CancelProcessing,
      data: {
        videoIds: data.videoIds
      }
    });

    await mutateStorageItem({
      item: statusProgressItem,
      mutator(current) {
        for (const videoId of data.videoIds) {
          delete current[videoId];
        }
      }
    });

    const sequenceTabId = getCurrentSequenceTabId();
    for (const videoId of data.videoIds) {
      cancelBackgroundDownload(videoId);
      clearInFlightDownload(videoId);
      await dropPendingRetry(videoId);
      signalVideoComplete(videoId);
      const trackedTabIds = getTabIdsForVideo(videoId);
      for (const tabId of trackedTabIds) {
        await sendMessageToTab({
           type: MessageType.UpdateDownloadProgress,
           data: {
          videoId,
          ...progressRemoval
        },
           tabId 
});
      }

      const isSequenceTabUntouched = sequenceTabId && !trackedTabIds.includes(sequenceTabId);
      if (isSequenceTabUntouched) {
        await sendMessageToTab({
 type: MessageType.UpdateDownloadProgress,
           data: {
          videoId,
          ...progressRemoval
        },
           tabId: sequenceTabId 
});
      }
    }

    clearCurrentSequenceTabId();
    await removeFromPopupList(data.videoIds);
    await cancelDownloads(data.videoIds);
  });

  onMessage(MessageType.DownloadBlobUrl, async ({ data }) => {
    const { blobUrl, filename, videoId } = data;
    const tabId = getTabIdsForVideo(videoId)[0] ?? -1;
    try {
      const downloadId = await browser.downloads.download({
        url: blobUrl,
        filename
      });
      clearIframeAutoRetry(videoId);
      followSavedFile({
        downloadId,
        videoId,
        filename,
        tabId
      });

      await sendMessageToTab({
 type: MessageType.UpdateDownloadProgress,
         data: {
        videoId,
        progress: 0,
        progressType: ProgressType.Video,
        isRemoved: true
      },
         tabId 
});

      await removeFromPopupList(videoId);
      signalVideoComplete(videoId);
    } catch (error) {
      log.warn("Blob URL download failed:", error);
      await reportDownloadFailed({
        videoId,
        tabId
      });
    }
  });

  onMessage(MessageType.AnnounceDownload, async ({ data, sender }) => {
    const tabId = sender.tab?.id;
    if (tabId === undefined) {
      return;
    }

    clearCancelledVideo(data.videoId);
    trackVideoForTab({
      videoId: data.videoId,
      tabId
    });
    await enqueueToPopupList({
      ...data,
      tabId,
      sourceUrl: sender.tab?.url
    });
  });

  onMessage(MessageType.StartBackgroundDownload, async ({ data, sender }) => {
    let tabId: number | undefined = data.originTabId ?? sender.tab?.id ?? getTabIdsForVideo(data.videoId)[0];
    const isTabIdMissing = !tabId;
    if (isTabIdMissing) {
      const [ytTab] = await browser.tabs.query({
        url: "*://*.youtube.com/*",
        active: true
      });
      tabId = ytTab?.id;
    }

    const resolvedTabId = tabId ?? -1;
    clearCancelledVideo(data.videoId);
    const sourceUrl = data.sourceUrl ?? sender.tab?.url;
    const enrichedRequest = sourceUrl ? {
      ...data,
      sourceUrl
    } : data;
    trackVideoForTab({
      videoId: data.videoId,
      tabId: resolvedTabId
    });
    await enqueueToPopupList({
      videoId: data.videoId,
      type: data.type,
      filenameOutput: data.filenameOutput,
      quality: resolveQualityLabel(data),
      tabId: resolvedTabId,
      sourceUrl,
      title: data.metadata?.title,
      channel: data.metadata?.artist,
      thumbnailUrl: data.metadata?.thumbnailUrl,
      lengthSeconds: data.metadata?.lengthSeconds
    });
    startBackgroundDownload({
      request: enrichedRequest,
      tabId: resolvedTabId
    }).catch(() => {});

    await sendMessageToTab({
       type: MessageType.StartKeepalive,
       data: {
       videoId: data.videoId 
    },
       tabId: resolvedTabId 
    });
  });

  onMessage(MessageType.RequestDirectUrlDownload, async ({ data }) => {
    const { videoId, tabId, request } = data;
    const downloadId = await tryDirectUrlDownload({ request });
    if (downloadId !== null) {
      clearIframeAutoRetry(videoId);
      followSavedFile({
        downloadId,
        videoId,
        filename: request.filenameOutput,
        tabId
      });

      await sendMessageToTab({
 type: MessageType.UpdateDownloadProgress,
         data: {
        videoId,
        progress: 0,
        progressType: ProgressType.Video,
        isRemoved: true
      },
         tabId 
});

      await removeFromPopupList(videoId);
      signalVideoComplete(videoId);
      return;
    }

    await sendMessage(MessageType.RequestWatchPageFallback, {
      videoId,
      tabId,
      request
    });
  });

  onMessage(MessageType.RequestWatchPageFallback, ({ data }) => {
    const { videoId, tabId, request } = data;
    handleIframeFallback({
      request,
      tabId,
      videoId,
      onExhausted: handleTerminalFailure
    }).catch(() => {});
  });

  onMessage(MessageType.WorkerDownloadComplete, async ({ data }) => {
    const { videoId } = data;
    clearIframeAutoRetry(videoId);
    clearInFlightDownload(videoId);
  });

  onMessage(MessageType.ReportWorkerDownloadFailed, async ({ data }) => {
    const { videoId, tabId, isUnavailable } = data;
    const isCancelAbort = isVideoCancelled(videoId);
    if (isCancelAbort) {
      return;
    }

    if (isUnavailable) {
      await handleUnavailableVideo({
        videoId,
        tabId
      });
      return;
    }

    await handleTerminalFailure({
      videoId,
      tabId
    });
  });

  onMessage(MessageType.ForwardProgressUpdate, async ({ data }) => {
    touchVideoActivity({
      videoId: data.videoId,
      phase: data.progressType === ProgressType.FFmpeg ? VideoPhase.Processing : VideoPhase.Capture
    });
    const { tabId, ...progressData } = data;
    if (isVideoCancelled(progressData.videoId)) {
      return;
    }

    const isComplete = progressData.progress >= 1 && progressData.progressType === ProgressType.FFmpeg;
    await mutateStorageItem({
      item: statusProgressItem,
      mutator(current) {
        current[progressData.videoId] = {
          isDownloading: !isComplete,
          isDone: isComplete,
          progress: progressData.progress,
          progressType: progressData.progressType,
          ...(progressData.downloadedBytes !== undefined && {
            downloadedBytes: progressData.downloadedBytes
          }),
          ...(progressData.totalBytes !== undefined && {
            totalBytes: progressData.totalBytes
          }),
          ...(progressData.bytesPerSecond !== undefined && {
            bytesPerSecond: progressData.bytesPerSecond
          })
        };
      }
    });

    await sendMessageToTab({
       type: MessageType.UpdateDownloadProgress,
       data: progressData,
       tabId 
    });
  });

  onMessage(MessageType.ReportPageProgress, async ({ data, sender }) => {
    touchVideoActivity({
      videoId: data.videoId,
      phase: VideoPhase.Capture
    });

    if (isVideoCancelled(data.videoId)) {
      return;
    }

    const tabId = sender.tab?.id ?? getTabIdsForVideo(data.videoId)[0] ?? -1;
    await mutateStorageItem({
      item: statusProgressItem,
      mutator(current) {
        current[data.videoId] = {
          isDownloading: true,
          isDone: false,
          progress: data.progress,
          progressType: data.progressType
        };
      }
    });

    await sendMessageToTab({
 type: MessageType.UpdateDownloadProgress,
       data: {
      videoId: data.videoId,
      progress: data.progress,
      progressType: data.progressType
    },
       tabId 
});
  });
}
