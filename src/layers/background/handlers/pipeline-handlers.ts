import { touchVideoActivity, VideoPhase } from "@/layers/background/queue/sequential-queue";
import { enqueueToPopupList, removeFromPopupList } from "@/layers/background/queue/popup-list";
import { resolveTabId } from "@/layers/background/queue/tab-tracker";
import { registerRecentDownloadHandlers } from "@/layers/background/recent/recent-downloads";
import { registerPipelineQueueHandlers } from "./pipeline-queue-handlers";
import { clearCancelledVideo, isVideoCancelled, updateStatusProgress } from "./pipeline-state";
import { MessageType, onMessage, sendMessageToTab } from "@/lib/messaging/messaging";
import { OffscreenMessageType, sendToOffscreen } from "@/lib/messaging/offscreen-messaging";
import { createLogger, LogScope } from "@/lib/utils/logger";
import { ProgressType } from "@/types";

const log = createLogger(LogScope.Background);

export { markVideosCancelled } from "./pipeline-state";

const muxCancelledVideoIds = new Set<string>();

export function addMuxCancelledVideoIds(videoIds: string[]) {
  for (const videoId of videoIds) {
    muxCancelledVideoIds.add(videoId);
  }
}

export function registerPipelineHandlers() {
  registerRecentDownloadHandlers();
  registerPipelineQueueHandlers();

  onMessage(MessageType.ProcessStreamError, async ({ data, sender }) => {
    const tabId = resolveTabId({
      sender,
      videoId: data.videoId
    });
    if (!tabId) {
      return;
    }

    const isCancelStreamAbort = isVideoCancelled(data.videoId);
    if (isCancelStreamAbort) {
      sendToOffscreen({
        type: OffscreenMessageType.RemoveDownloadIframe,
        data: {
          videoId: data.videoId
        }
      });
      return;
    }

    log.error("Stream error for", data.videoId, data.error);
    await sendMessageToTab(
      {
 type: MessageType.UpdateDownloadProgress,
         data: {
        videoId: data.videoId,
        progress: 0,
        progressType: ProgressType.Video,
        isRemoved: true,
        isFailed: true
      },
         tabId 
}
    );
    sendToOffscreen({
      type: OffscreenMessageType.RemoveDownloadIframe,
      data: {
        videoId: data.videoId
      }
    });
  });

  onMessage(MessageType.PipelineStart, async ({ data }) => {
    touchVideoActivity({
      videoId: data.videoId,
      phase: VideoPhase.Processing
    });
    const isCancelled = isVideoCancelled(data.videoId);
    if (!isCancelled) {
      muxCancelledVideoIds.delete(data.videoId);
      await enqueueToPopupList({
        videoId: data.videoId,
        type: data.type,
        filenameOutput: data.filenameOutput,
        tabId: data.tabId,
        sourceUrl: data.sourceUrl
      });
    } else {
      muxCancelledVideoIds.add(data.videoId);
      sendToOffscreen({
        type: OffscreenMessageType.CancelProcessing,
        data: {
          videoIds: [data.videoId]
        }
      });
    }

    clearCancelledVideo(data.videoId);
  });

  onMessage(MessageType.PipelineProgress, async ({ data }) => {
    touchVideoActivity({
      videoId: data.videoId,
      phase: VideoPhase.Processing
    });
    const { videoId, progress, progressType, tabId } = data;
    if (isVideoCancelled(videoId)) {
      return;
    }

    const isComplete = progress >= 1 && progressType === ProgressType.FFmpeg;
    await updateStatusProgress({
      mutate(current) {
        current[videoId] = {
          isDownloading: !isComplete,
          isDone: isComplete,
          progress,
          progressType
        };
      },
      progressUpdate: {
        videoId,
        progress,
        progressType
      },
      tabId
    });
  });

  onMessage(MessageType.PipelineRemoval, async ({ data }) => {
    const { videoId, tabId } = data;
    const wasMuxCancelled = muxCancelledVideoIds.delete(videoId);
    await updateStatusProgress({
      mutate(current) {
        if (wasMuxCancelled) {
          delete current[videoId];
          return;
        }

        current[videoId] = {
          isDownloading: false,
          isDone: false,
          isFailed: true,
          progress: 0,
          progressType: ""
        };
      },
      progressUpdate: {
        videoId,
        progress: 0,
        progressType: ProgressType.Video,
        isRemoved: true,
        isFailed: !wasMuxCancelled
      },
      tabId
    });
    await removeFromPopupList(videoId);
    sendToOffscreen({
      type: OffscreenMessageType.RemoveDownloadIframe,
      data: {
        videoId
      }
    });
  });
}
