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
import { notifyWatchTabsOnComplete, trackDownloadCompleteOnce } from "@/layers/background/recent/recent-downloads";
import type { NotifyWatchTabsParams } from "@/layers/background/recent/recent-downloads";
import { isVideoCancelled } from "@/layers/background/handlers/pipeline-state";
import { sendRemovedProgress } from "./progress-messages";
import { MessageType, onMessage, sendMessage } from "@/lib/messaging/messaging";
import type { Prettify, VideoTabParams } from "@/types";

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
