import {
  clearInFlightDownload,
  handleTerminalFailure,
  handleUnavailableVideo,
  reportDownloadFailed
} from "@/layers/background/download/background-downloader";
import { tryDirectUrlDownload } from "@/layers/background/download/direct-url-download";
import { clearIframeAutoRetry } from "@/layers/background/download/iframe-auto-retries";
import { handleIframeFallback } from "@/layers/background/download/iframe-fallback";
import { removeFromPopupList } from "@/layers/background/queue/popup-list";
import { signalVideoComplete } from "@/layers/background/queue/sequential-queue";
import { getTabIdsForVideo } from "@/layers/background/queue/tab-tracker";
import { notifyWatchTabsOnComplete, trackDownloadCompleteOnce } from "@/layers/background/recent/recent-downloads";
import type { NotifyWatchTabsParams } from "@/layers/background/recent/recent-downloads";
import { isVideoCancelled } from "@/layers/background/handlers/pipeline-state";
import { sendRemovedProgress } from "./progress-messages";
import { MessageType, onMessage, sendMessage } from "@/lib/messaging/messaging";
import { createLogger, LogScope } from "@/lib/utils/logger";
import type { Prettify, VideoTabParams } from "@/types";

const log = createLogger(LogScope.Background);

type SavedFileParams = Prettify<NotifyWatchTabsParams & VideoTabParams>;

// These routes report the video done as soon as the browser takes the file, so the playlist moves on
// while a long file still writes. If the browser then gives up writing it, the video flips to failed
function followSavedFile({ downloadId, videoId, filename, tabId }: SavedFileParams) {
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

async function completeSavedDownload(params: SavedFileParams) {
  const { videoId, tabId } = params;
  clearIframeAutoRetry(videoId);
  followSavedFile(params);
  await sendRemovedProgress({
    videoId,
    tabId
  });
  await removeFromPopupList(videoId);
  signalVideoComplete(videoId);
}

export function registerFinishHandlers() {
  onMessage(MessageType.DownloadBlobUrl, async ({ data }) => {
    const { blobUrl, filename, videoId } = data;
    const tabId = getTabIdsForVideo(videoId)[0] ?? -1;
    try {
      const downloadId = await browser.downloads.download({
        url: blobUrl,
        filename
      });
      await completeSavedDownload({
        downloadId,
        videoId,
        filename,
        tabId
      });
    } catch (error) {
      log.warn("Blob URL download failed:", error);
      await reportDownloadFailed({
        videoId,
        tabId
      });
    }
  });

  onMessage(MessageType.RequestDirectUrlDownload, async ({ data }) => {
    const { videoId, tabId, request } = data;
    const downloadId = await tryDirectUrlDownload({ request });
    if (downloadId !== null) {
      await completeSavedDownload({
        downloadId,
        videoId,
        filename: request.filenameOutput,
        tabId
      });
      return;
    }

    await sendMessage(MessageType.RequestWatchPageFallback, {
      videoId,
      tabId,
      request
    });
  });

  onMessage(MessageType.RequestWatchPageFallback, ({ data }) => {
    handleIframeFallback({
      ...data,
      onExhausted: handleTerminalFailure
    }).catch(() => {});
  });

  onMessage(MessageType.WorkerDownloadComplete, async ({ data }) => {
    clearIframeAutoRetry(data.videoId);
    clearInFlightDownload(data.videoId);
  });

  onMessage(MessageType.ReportWorkerDownloadFailed, async ({ data }) => {
    const { videoId, tabId, isUnavailable } = data;
    if (isVideoCancelled(videoId)) {
      return;
    }

    const handleFailure = isUnavailable ? handleUnavailableVideo : handleTerminalFailure;
    await handleFailure({
      videoId,
      tabId
    });
  });
}
